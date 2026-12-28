import * as sdk from '@aws-sdk/client-dynamodb'
import { Test } from '@nestjs/testing'
import { ConfigModule } from '@turystack/nestjs-config'
import { Redis } from 'ioredis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { RATE_LIMIT_STORE } from '@/rate-limit.constants.js'
import { RateLimitModule } from '@/rate-limit.module.js'
import { RateLimitService } from '@/rate-limit.service.js'
import type { RateLimitModuleOptions } from '@/rate-limit.types.js'
import { RATE_LIMIT_TABLE, rateLimitTableName } from '@/table.js'

import { DynamoDbRateLimitStore } from '@/store/dynamodb.store.js'
import { RedisRateLimitStore } from '@/store/redis.store.js'

const { destroy, DynamoDBClient, redis, send } = vi.hoisted(() => {
	const destroy = vi.fn()
	const send = vi.fn()

	return {
		DynamoDBClient: vi.fn(
			class {
				destroy = destroy
				send = send
			},
		),
		destroy,
		redis: {
			disconnect: vi.fn(),
			quit: vi.fn(),
			status: 'ready',
		},
		send,
	}
})

vi.mock('ioredis', () => ({
	Redis: vi.fn(function open() {
		return redis
	}),
}))

vi.mock('@aws-sdk/client-dynamodb', async (importOriginal) => ({
	...(await importOriginal<object>()),
	DynamoDBClient,
}))

const compile = (options: Parameters<typeof RateLimitModule.register>[0]) =>
	Test.createTestingModule({
		imports: [
			RateLimitModule.register(options),
		],
	}).compile()

const REDIS = {
	adapter: 'redis',
	redis: {
		url: 'redis://rate-limit:6379',
	},
} as const

const DYNAMODB = {
	dynamodb: {
		tablePrefix: 'dev-acme-',
	},
} as const

/** What a config factory can hand over, whatever the types say. */
const untyped = (options: unknown) => options as RateLimitModuleOptions

const awsError = (name: string, message: string) =>
	Object.assign(new Error(message), {
		name,
	})

describe('RateLimitModule', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		send.mockResolvedValue({})
		redis.status = 'ready'
	})

	afterEach(() => {
		vi.unstubAllEnvs()
	})

	describe('adapter dynamodb', () => {
		it('is the default, on the table of the library under the prefix', async () => {
			const moduleRef = await compile({
				dynamodb: {
					endpoint: 'http://localhost:8000',
					region: 'us-east-1',
					tablePrefix: 'dev-acme-',
				},
			})

			expect(RateLimitModule.register(DYNAMODB).global).toBe(true)
			expect(moduleRef.get(RateLimitService)).toBeInstanceOf(RateLimitService)
			expect(moduleRef.get(RATE_LIMIT_STORE)).toBeInstanceOf(
				DynamoDbRateLimitStore,
			)
			expect(DynamoDBClient).toHaveBeenCalledWith({
				endpoint: 'http://localhost:8000',
				region: 'us-east-1',
			})
			expect(rateLimitTableName('dev-acme-')).toBe('dev-acme-rate-limit')
			expect(RATE_LIMIT_TABLE).toEqual({
				billingMode: 'PAY_PER_REQUEST',
				name: 'rate-limit',
				partitionKey: 'pk',
				ttlAttribute: 'expires_at',
			})
			// Starting reads the table once: a missing one is found here.
			expect(send).toHaveBeenCalledTimes(1)
			expect(send.mock.calls[0]?.[0]).toBeInstanceOf(sdk.GetItemCommand)
			expect(send.mock.calls[0]?.[0].input.TableName).toBe(
				'dev-acme-rate-limit',
			)
			expect(Redis).not.toHaveBeenCalled()
		})

		it('takes a whole table name in place of the prefix', async () => {
			await compile({
				dynamodb: {
					tableName: 'limits-of-acme',
				},
			})

			expect(send.mock.calls[0]?.[0].input.TableName).toBe('limits-of-acme')
		})

		it('closes the client it opened, never the one it was given', async () => {
			const own = await compile(DYNAMODB)
			await own.close()
			expect(destroy).toHaveBeenCalledTimes(1)

			const client = {
				destroy: vi.fn(),
				send: vi.fn(async () => ({})),
			}
			const given = await compile({
				dynamodb: {
					client,
					tablePrefix: 'dev-acme-',
				},
			})
			await given.close()

			expect(client.send).toHaveBeenCalledTimes(1)
			expect(client.destroy).not.toHaveBeenCalled()
			expect(DynamoDBClient).toHaveBeenCalledTimes(1)
		})

		it('does not start without its table, and says how to create it', async () => {
			const cause = awsError('ResourceNotFoundException', 'not found')
			send.mockRejectedValue(cause)

			const error = (await compile({
				dynamodb: {
					endpoint: 'http://localhost:8000',
					tablePrefix: 'dev-acme-',
				},
			}).catch((caught: unknown) => caught)) as Error

			expect(error.cause).toBe(cause)
			expect(error.message.split('\n')).toEqual([
				expect.stringMatching(
					/table "dev-acme-rate-limit" does not exist.*RATE_LIMIT_TABLE of @turystack\/nestjs-rate-limit\/table/,
				),
				'  aws dynamodb create-table --table-name dev-acme-rate-limit --billing-mode PAY_PER_REQUEST --attribute-definitions AttributeName=pk,AttributeType=S --key-schema AttributeName=pk,KeyType=HASH --endpoint-url http://localhost:8000',
				'  aws dynamodb update-time-to-live --table-name dev-acme-rate-limit --time-to-live-specification Enabled=true,AttributeName=expires_at --endpoint-url http://localhost:8000',
			])
			expect(destroy).toHaveBeenCalledTimes(1)
		})

		it('does not start on a table with another key', async () => {
			send.mockRejectedValue(
				awsError(
					'ValidationException',
					'The provided key element does not match the schema',
				),
			)

			await expect(compile(DYNAMODB)).rejects.toThrow(
				'does not fit (The provided key element does not match the schema)',
			)
		})

		it('lets any other error of AWS through', async () => {
			const denied = awsError('AccessDeniedException', 'not authorized')
			send.mockRejectedValue(denied)

			await expect(compile(DYNAMODB)).rejects.toBe(denied)
		})
	})

	describe('adapter redis', () => {
		it('connects to the configured url and loads no AWS client', async () => {
			const moduleRef = await compile(REDIS)

			expect(moduleRef.get(RATE_LIMIT_STORE)).toBeInstanceOf(
				RedisRateLimitStore,
			)
			expect(Redis).toHaveBeenCalledWith('redis://rate-limit:6379')
			expect(DynamoDBClient).not.toHaveBeenCalled()
		})

		it('closes the connection with the application, up or not', async () => {
			const connected = await compile(REDIS)
			await connected.close()
			expect(redis.quit).toHaveBeenCalledTimes(1)

			redis.status = 'reconnecting'
			const away = await compile(REDIS)
			await away.close()
			expect(redis.quit).toHaveBeenCalledTimes(1)
			expect(redis.disconnect).toHaveBeenCalledTimes(1)
		})
	})

	describe('options the application cannot start with', () => {
		it.each([
			[
				'no options, as 1.x allowed',
				undefined,
				/the default since 2\.0, needs a table of its own.*tablePrefix.*adapter: "redis".*Migrating from 1\.x/,
			],
			[
				'an environment with no prefix',
				{
					dynamodb: {
						tablePrefix: undefined,
					},
				},
				/needs a table of its own/,
			],
			[
				'redis options with no adapter',
				{
					redis: REDIS.redis,
				},
				/add adapter: "redis" to keep Redis.*Migrating from 1\.x/,
			],
			[
				'redis with no url',
				{
					adapter: 'redis',
				},
				/needs redis\.url/,
			],
			[
				'an adapter that does not exist',
				{
					adapter: 'memcached',
				},
				/unknown adapter "memcached"; use "dynamodb" or "redis"/,
			],
		])('refuses %s', async (_case, options, message) => {
			await expect(compile(untyped(options))).rejects.toThrow(message)
		})
	})

	describe('config factory', () => {
		it('resolves the options from ConfigService', async () => {
			vi.stubEnv('DYNAMODB_TABLE_PREFIX', 'stg-acme-')

			await Test.createTestingModule({
				imports: [
					ConfigModule.register({
						envFilePath: false,
						schema: {
							DYNAMODB_TABLE_PREFIX: z.string(),
						},
					}),
					RateLimitModule.register((config) => ({
						dynamodb: {
							tablePrefix: config.get('DYNAMODB_TABLE_PREFIX') as string,
						},
					})),
				],
			}).compile()

			expect(send.mock.calls[0]?.[0].input.TableName).toBe(
				'stg-acme-rate-limit',
			)
		})

		it('is refused without ConfigModule', async () => {
			await expect(compile(() => REDIS)).rejects.toThrow(
				'[RateLimitModule] register((config) => ...) requires ConfigModule (@turystack/nestjs-config) to be registered',
			)
		})
	})

	it.each([
		[
			'@aws-sdk/client-dynamodb',
			DYNAMODB,
		],
		[
			'ioredis',
			REDIS,
		],
	])('names %s when its adapter is used without it', async (name, options) => {
		vi.resetModules()
		vi.doMock(name, () => {
			throw new Error('Cannot find package')
		})

		try {
			const { openRateLimitStorage } = await import(
				'@/store/rate-limit.storage.js'
			)

			await expect(openRateLimitStorage(options)).rejects.toThrow(
				`pnpm add ${name}`,
			)
		} finally {
			vi.doUnmock(name)
			vi.resetModules()
		}
	})
})
