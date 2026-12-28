/**
 * The DynamoDB table of the rate limit, for whoever creates it: the infrastructure
 * of the project and the local environment. It is this library's alone.
 *
 * `partitionKey` is the only key, a String. `ttlAttribute` is a Number, epoch
 * seconds. This entry (`@turystack/nestjs-rate-limit/table`) loads neither Nest nor
 * the AWS SDK.
 */
export const RATE_LIMIT_TABLE = {
	billingMode: 'PAY_PER_REQUEST',
	name: 'rate-limit',
	partitionKey: 'pk',
	ttlAttribute: 'expires_at',
} as const

/**
 * The table of an environment: `rateLimitTableName('dev-acme-')` is
 * `dev-acme-rate-limit`.
 */
export const rateLimitTableName = (tablePrefix: string): string =>
	`${tablePrefix}${RATE_LIMIT_TABLE.name}`
