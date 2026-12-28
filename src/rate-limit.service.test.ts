import { Test } from '@nestjs/testing'
import { AppError, TooManyRequestsError } from '@turystack/exceptions'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RATE_LIMIT_STORE } from '@/rate-limit.constants.js'
import { RateLimitExceededError } from '@/rate-limit.errors.js'
import { RateLimitService } from '@/rate-limit.service.js'

import type { RateLimitStore } from '@/store/rate-limit.store.js'

describe('RateLimitService', () => {
	let service: RateLimitService
	let store: RateLimitStore

	const counted = (count: number, remainingMilliseconds: number) =>
		vi.mocked(store.hit).mockResolvedValue({
			count,
			remainingMilliseconds,
		})
	const refusalOf = async (
		key: string,
		options: {
			limit: number
			window: number
		},
	) =>
		(await service
			.consume(key, options)
			.catch((caught: unknown) => caught)) as RateLimitExceededError

	beforeEach(async () => {
		const moduleRef = await Test.createTestingModule({
			providers: [
				RateLimitService,
				{
					provide: RATE_LIMIT_STORE,
					useValue: {
						hit: vi.fn(),
					},
				},
			],
		}).compile()

		service = moduleRef.get<RateLimitService>(RateLimitService)
		store = moduleRef.get<RateLimitStore>(RATE_LIMIT_STORE)
	})

	it('allows the calls up to the limit, one request each', async () => {
		const options = {
			limit: 10,
			window: 60_000,
		}

		for (const count of [
			1,
			10,
		]) {
			counted(count, 60_000)
			await expect(
				service.consume('user:123', options),
			).resolves.toBeUndefined()
		}

		expect(vi.mocked(store.hit).mock.calls).toEqual([
			[
				'user:123',
				60_000,
			],
			[
				'user:123',
				60_000,
			],
		])
	})

	it('throws rate_limit.exceeded as a 429 with a human message, the key off the body', async () => {
		counted(2, 700)

		const error = await refusalOf('api:endpoint', {
			limit: 1,
			window: 1_000,
		})

		expect(error).toBeInstanceOf(RateLimitExceededError)
		expect(error).toBeInstanceOf(TooManyRequestsError)
		expect(error).toBeInstanceOf(AppError)
		expect(error).toMatchObject({
			code: 'rate_limit.exceeded',
			key: 'api:endpoint',
			limiter: 'api',
			message: 'Too many requests. Try again later.',
			statusCode: 429,
		})
		expect(RateLimitExceededError.code).toBe('rate_limit.exceeded')
	})

	it('keeps an email key in full on the error, for the log line', async () => {
		counted(2, 700)

		const error = await refusalOf('login:bia@acme.com', {
			limit: 1,
			window: 1_000,
		})

		expect(error.key).toBe('login:bia@acme.com')
		expect(error.limiter).toBe('login')
		expect(error).not.toHaveProperty('keyDigest')
	})

	it.each([
		[
			'the seconds left, rounded up',
			18_500,
			19,
		],
		[
			'at least one second',
			0,
			1,
		],
		[
			'never more than the window, whatever the other clock says',
			90_000,
			60,
		],
	])('refuses with %s', async (_case, remaining, retryAfter) => {
		counted(6, remaining)

		const error = await refusalOf('login:bia@acme.com', {
			limit: 5,
			window: 60_000,
		})

		expect(error.metadata?.retry_after).toBe(retryAfter)
	})

	it('refuses a window with no end, before the storage', async () => {
		for (const window of [
			0,
			-1,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		]) {
			await expect(
				service.consume('user:123', {
					limit: 1,
					window,
				}),
			).rejects.toThrow('window must be a positive number of milliseconds')
		}

		expect(store.hit).not.toHaveBeenCalled()
	})

	it('lets an error of the storage through', async () => {
		vi.mocked(store.hit).mockRejectedValue(new Error('boom'))

		await expect(
			service.consume('user:123', {
				limit: 1,
				window: 1_000,
			}),
		).rejects.toThrow('boom')
	})
})
