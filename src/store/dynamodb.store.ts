import { createHash } from 'node:crypto'

import { RATE_LIMIT_TABLE } from '@/table.js'

import type { RateLimitHit, RateLimitStore } from '@/store/rate-limit.store.js'

const MAX_PARTITION_KEY_BYTES = 2_048
// A window that ended is opened again by one caller; the others then count on
// it. No honest contention refuses the same caller ten times in a row.
const MAX_ATTEMPTS = 10

/**
 * `valid_until` is epoch milliseconds and ends the window: an expired item
 * stays in the table until AWS deletes it, days later. `expires_at` is the
 * same instant in seconds, for that deletion only.
 */
const ATTRIBUTE_NAMES = {
	'#count': 'count',
	'#expiresAt': RATE_LIMIT_TABLE.ttlAttribute,
	'#pk': RATE_LIMIT_TABLE.partitionKey,
	'#validUntil': 'valid_until',
} as const

/** Counts on the open window, or opens the first one. */
const COUNT = {
	ConditionExpression: 'attribute_not_exists(#pk) OR #validUntil > :now',
	UpdateExpression:
		'ADD #count :one SET #validUntil = if_not_exists(#validUntil, :validUntil), #expiresAt = if_not_exists(#expiresAt, :expiresAt)',
}

/**
 * Opens a window over the one that ended. Conditioned on it being over, so one
 * caller starts the count again and two windows never mix.
 */
const REOPEN = {
	ConditionExpression: 'attribute_not_exists(#pk) OR #validUntil <= :now',
	UpdateExpression:
		'SET #count = :one, #validUntil = :validUntil, #expiresAt = :expiresAt',
}

type AttributeValue = {
	N?: string
	S?: string
}

/** The command class of `@aws-sdk/client-dynamodb` the store sends. */
export type DynamoDbRateLimitCommands = {
	UpdateItemCommand: new (input: never) => unknown
}

export type DynamoDbRateLimitStoreOptions = {
	/** A `DynamoDBClient`, or anything with its `send`. */
	client: {
		send(command: unknown): Promise<unknown>
	}
	/** The SDK module itself: `await import('@aws-sdk/client-dynamodb')`. */
	commands: DynamoDbRateLimitCommands
	/** A table of the shape of `RATE_LIMIT_TABLE`. */
	tableName: string
	/** Current time, epoch milliseconds. Defaults to `Date.now`. */
	now?: () => number
}

const number = (value: number): AttributeValue => ({
	N: String(value),
})

/** The key itself; its digest when it is longer than DynamoDB takes. */
const partitionKey = (key: string) =>
	Buffer.byteLength(key) <= MAX_PARTITION_KEY_BYTES
		? key
		: `sha256:${createHash('sha256').update(key).digest('hex')}`

/**
 * {@link RateLimitStore} on one DynamoDB table (low-level
 * `@aws-sdk/client-dynamodb`): one item per key, counted by one conditional
 * write per hit — two on the hit that finds the window over.
 */
export class DynamoDbRateLimitStore implements RateLimitStore {
	private readonly now: () => number

	constructor(private readonly options: DynamoDbRateLimitStoreOptions) {
		this.now = options.now ?? Date.now
	}

	async hit(key: string, windowMilliseconds: number): Promise<RateLimitHit> {
		for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
			const now = this.now()
			const item = await this.write(
				key,
				attempt % 2 === 0 ? COUNT : REOPEN,
				now,
				now + windowMilliseconds,
			)

			if (item) {
				return {
					count: Number(item.count?.N),
					remainingMilliseconds: Math.max(0, Number(item.valid_until?.N) - now),
				}
			}
		}

		throw new Error(
			`[RateLimitModule] the window of "${key}" in table ${this.options.tableName} kept changing under ${MAX_ATTEMPTS} conditional writes`,
		)
	}

	/** The item as it was left, or `undefined` when the condition refused it. */
	private async write(
		key: string,
		expressions: typeof COUNT,
		now: number,
		validUntil: number,
	): Promise<Record<string, AttributeValue> | undefined> {
		try {
			const response = (await this.options.client.send(
				new this.options.commands.UpdateItemCommand({
					...expressions,
					ExpressionAttributeNames: ATTRIBUTE_NAMES,
					ExpressionAttributeValues: {
						':expiresAt': number(Math.ceil(validUntil / 1_000)),
						':now': number(now),
						':one': number(1),
						':validUntil': number(validUntil),
					},
					Key: {
						[RATE_LIMIT_TABLE.partitionKey]: {
							S: partitionKey(key),
						},
					},
					ReturnValues: 'ALL_NEW',
					TableName: this.options.tableName,
				} as never),
			)) as {
				Attributes: Record<string, AttributeValue>
			}

			return response.Attributes
		} catch (error) {
			const isRefused =
				error instanceof Error &&
				error.name === 'ConditionalCheckFailedException'

			if (!isRefused) {
				throw error
			}

			return undefined
		}
	}
}
