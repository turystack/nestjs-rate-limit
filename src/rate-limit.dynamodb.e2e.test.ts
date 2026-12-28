import { GetItemCommand } from '@aws-sdk/client-dynamodb'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { describeRateLimitBehavior } from '@/rate-limit.behavior.fixture.js'
import { RateLimitModule } from '@/rate-limit.module.js'
import { RateLimitService } from '@/rate-limit.service.js'
import { dynamoDbStorage } from '@/storage.fixture.js'

describeRateLimitBehavior(dynamoDbStorage())

describe('rate limit · dynamodb, the table', () => {
	const storage = dynamoDbStorage()

	beforeAll(storage.start, 30_000)
	afterAll(storage.stop)

	it('keeps one item per key, under the key as it is written', async () => {
		const moduleRef = await Test.createTestingModule({
			imports: [
				RateLimitModule.register(storage.options),
			],
		}).compile()
		const longest = 'k'.repeat(2_048)

		for (const key of [
			'login:ana',
			longest,
			`${longest}k`,
		]) {
			await moduleRef.get(RateLimitService).consume(key, {
				limit: 1,
				window: 1_000,
			})
		}

		const { Item } = await storage.client.send(
			new GetItemCommand({
				ConsistentRead: true,
				Key: {
					pk: {
						S: 'login:ana',
					},
				},
				TableName: storage.tableName,
			}),
		)
		expect(Object.keys(Item ?? {}).sort()).toEqual([
			'count',
			'expires_at',
			'pk',
			'valid_until',
		])
	})

	it('does not start without its table, and says how to create it', async () => {
		await expect(
			Test.createTestingModule({
				imports: [
					RateLimitModule.register({
						dynamodb: {
							client: storage.client,
							tablePrefix: 'nowhere-',
						},
					}),
				],
			}).compile(),
		).rejects.toThrow(
			/"nowhere-rate-limit" does not exist[\s\S]*create-table --table-name nowhere-rate-limit/,
		)
	})
})
