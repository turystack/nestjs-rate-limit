import * as sdk from '@aws-sdk/client-dynamodb'
import { describe, expect, it, vi } from 'vitest'

import { DynamoDbRateLimitStore } from '@/store/dynamodb.store.js'

const NOW = 1_800_000_000_123

type Sent = {
	input: Record<string, unknown>
}

const counted = (count: number, validUntil: number) => ({
	Attributes: {
		count: {
			N: String(count),
		},
		valid_until: {
			N: String(validUntil),
		},
	},
})

const refusal = () =>
	new sdk.ConditionalCheckFailedException({
		$metadata: {},
		message: 'The conditional request failed',
	})

function createStore() {
	const send = vi.fn(
		async (_command: unknown): Promise<unknown> => counted(1, NOW + 1_500),
	)
	const store = new DynamoDbRateLimitStore({
		client: {
			send,
		},
		commands: sdk,
		now: () => NOW,
		tableName: 'dev-acme-rate-limit',
	})

	return {
		send,
		sent: (index = 0) => send.mock.calls[index]?.[0] as Sent,
		store,
	}
}

describe('DynamoDbRateLimitStore', () => {
	it('counts and reads the end of the window in one write', async () => {
		const { send, sent, store } = createStore()

		expect(await store.hit('login:ana', 1_500)).toEqual({
			count: 1,
			remainingMilliseconds: 1_500,
		})
		expect(send).toHaveBeenCalledTimes(1)
		expect(sent()).toBeInstanceOf(sdk.UpdateItemCommand)
		expect(sent().input).toEqual({
			ConditionExpression: 'attribute_not_exists(#pk) OR #validUntil > :now',
			ExpressionAttributeNames: {
				'#count': 'count',
				'#expiresAt': 'expires_at',
				'#pk': 'pk',
				'#validUntil': 'valid_until',
			},
			ExpressionAttributeValues: {
				':expiresAt': {
					N: '1800000002',
				},
				':now': {
					N: String(NOW),
				},
				':one': {
					N: '1',
				},
				':validUntil': {
					N: String(NOW + 1_500),
				},
			},
			Key: {
				pk: {
					S: 'login:ana',
				},
			},
			ReturnValues: 'ALL_NEW',
			TableName: 'dev-acme-rate-limit',
			UpdateExpression:
				'ADD #count :one SET #validUntil = if_not_exists(#validUntil, :validUntil), #expiresAt = if_not_exists(#expiresAt, :expiresAt)',
		})
	})

	it('opens the window again over one that ended', async () => {
		const { send, sent, store } = createStore()
		send.mockRejectedValueOnce(refusal())

		expect((await store.hit('login:ana', 1_500)).count).toBe(1)
		expect(sent(1).input).toMatchObject({
			ConditionExpression: 'attribute_not_exists(#pk) OR #validUntil <= :now',
			UpdateExpression:
				'SET #count = :one, #validUntil = :validUntil, #expiresAt = :expiresAt',
		})
	})

	it('counts on the window another caller opened first', async () => {
		const { send, sent, store } = createStore()
		send
			.mockRejectedValueOnce(refusal())
			.mockRejectedValueOnce(refusal())
			.mockResolvedValueOnce(counted(7, NOW + 900))

		expect(await store.hit('login:ana', 1_500)).toEqual({
			count: 7,
			remainingMilliseconds: 900,
		})
		expect(sent(2).input).toMatchObject({
			UpdateExpression: expect.stringContaining('ADD #count'),
		})
	})

	it('gives up on an item that never settles, naming the key and the table', async () => {
		const { send, store } = createStore()
		send.mockRejectedValue(refusal())

		await expect(store.hit('login:ana', 1_500)).rejects.toThrow(
			'"login:ana" in table dev-acme-rate-limit kept changing',
		)
		expect(send).toHaveBeenCalledTimes(10)
	})

	it('stores the digest of a key longer than DynamoDB takes', async () => {
		const { sent, store } = createStore()

		await store.hit('k'.repeat(2_049), 1_000)

		expect(sent().input).toMatchObject({
			Key: {
				pk: {
					S: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
				},
			},
		})
	})

	it('lets an error of AWS through', async () => {
		const { send, store } = createStore()
		send.mockRejectedValue(new Error('throttled'))

		await expect(store.hit('login:ana', 1_000)).rejects.toThrow('throttled')
	})
})
