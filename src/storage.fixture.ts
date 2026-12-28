import { randomUUID } from 'node:crypto'

import {
	CreateTableCommand,
	DeleteTableCommand,
	DynamoDBClient,
	UpdateTimeToLiveCommand,
} from '@aws-sdk/client-dynamodb'

import type { RateLimitModuleOptions } from '@/rate-limit.types.js'
import { RATE_LIMIT_TABLE, rateLimitTableName } from '@/table.js'

/** A real storage for the end-to-end suite: the same cases run on each one. */
export type TestStorage = {
	name: string
	options: RateLimitModuleOptions
	start(): Promise<void>
	stop(): Promise<void>
	/** Lets the time pass for the storage. */
	advance(milliseconds: number): Promise<void>
}

export const wait = (milliseconds: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6383'
const DYNAMODB_ENDPOINT =
	process.env.TEST_DYNAMODB_ENDPOINT ?? 'http://localhost:8004'

export const redisStorage: TestStorage = {
	advance: wait,
	name: 'redis',
	options: {
		adapter: 'redis',
		redis: {
			url: REDIS_URL,
		},
	},
	start: async () => undefined,
	stop: async () => undefined,
}

/**
 * The table of the library, created from its own definition on a DynamoDB
 * Local, under a prefix of this run. The clock moves ahead of the server: what
 * expired is still in the table, as it is on AWS.
 */
export function dynamoDbStorage(): TestStorage & {
	client: DynamoDBClient
	tableName: string
} {
	const isLocal = [
		'127.0.0.1',
		'localhost',
	].includes(new URL(DYNAMODB_ENDPOINT).hostname)

	if (!isLocal) {
		throw new Error(
			`TEST_DYNAMODB_ENDPOINT must be local, got ${DYNAMODB_ENDPOINT}`,
		)
	}

	const tablePrefix = `e2e-${randomUUID().slice(0, 8)}-`
	const tableName = rateLimitTableName(tablePrefix)
	const client = new DynamoDBClient({
		credentials: {
			accessKeyId: 'test',
			secretAccessKey: 'test',
		},
		endpoint: DYNAMODB_ENDPOINT,
		region: 'us-east-1',
	})
	let ahead = 0

	return {
		advance: async (milliseconds) => {
			ahead += milliseconds
		},
		client,
		name: 'dynamodb',
		options: {
			dynamodb: {
				client,
				now: () => Date.now() + ahead,
				tablePrefix,
			},
		},
		start: async () => {
			await client.send(
				new CreateTableCommand({
					AttributeDefinitions: [
						{
							AttributeName: RATE_LIMIT_TABLE.partitionKey,
							AttributeType: 'S',
						},
					],
					BillingMode: RATE_LIMIT_TABLE.billingMode,
					KeySchema: [
						{
							AttributeName: RATE_LIMIT_TABLE.partitionKey,
							KeyType: 'HASH',
						},
					],
					TableName: tableName,
				}),
			)
			await client.send(
				new UpdateTimeToLiveCommand({
					TableName: tableName,
					TimeToLiveSpecification: {
						AttributeName: RATE_LIMIT_TABLE.ttlAttribute,
						Enabled: true,
					},
				}),
			)
		},
		stop: async () => {
			await client.send(
				new DeleteTableCommand({
					TableName: tableName,
				}),
			)
			client.destroy()
		},
		tableName,
	}
}
