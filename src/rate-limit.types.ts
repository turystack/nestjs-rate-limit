/** Options for {@link RateLimitService.consume}. */
export type RateLimitOptions = {
	/** Maximum number of allowed requests within the window. */
	limit: number
	/** Time window in milliseconds. */
	window: number
}

/** Resolves the key of {@link RateLimit} from the arguments of the method. */
export type RateLimitKeyResolver<T extends unknown[] = unknown[]> =
	| string
	| ((methodArguments: T) => string | Promise<string>)

/** The DynamoDB table behind the `'dynamodb'` adapter: `RATE_LIMIT_TABLE`. */
export type RateLimitDynamoDbOptions = (
	| {
			/**
			 * What the names of the environment start with, `<stage>-<project>-`:
			 * the table is `<prefix>rate-limit`.
			 */
			tablePrefix: string
			tableName?: never
	  }
	| {
			/** The whole name, for a table named another way. */
			tableName: string
			tablePrefix?: never
	  }
) & {
	/**
	 * A `DynamoDBClient` of `@aws-sdk/client-dynamodb`, closed by whoever
	 * created it. Without it the module creates one from `region` and
	 * `endpoint`, and closes it with the application.
	 */
	client?: {
		send(command: unknown): Promise<unknown>
	}
	/** Region of the created client. */
	region?: string
	/** Endpoint of the created client — a local emulator only. */
	endpoint?: string
	/**
	 * Current time, epoch milliseconds. Every expiry is written and checked
	 * with it. Defaults to `Date.now`.
	 */
	now?: () => number
}

/** The Redis server behind the `'redis'` adapter. */
export type RateLimitRedisOptions = {
	/** Connection URL (e.g. `redis://localhost:6379`). */
	url: string
}

/**
 * Options for {@link RateLimitModule.register}: one storage adapter and its own
 * config. DynamoDB is the default; Redis is chosen by name.
 *
 * @example
 * ```ts
 * RateLimitModule.register({ dynamodb: { tablePrefix: 'dev-acme-' } })
 *
 * RateLimitModule.register({ adapter: 'redis', redis: { url: 'redis://localhost:6379' } })
 * ```
 */
export type RateLimitModuleOptions =
	| {
			/** Storage adapter. `'dynamodb'` when omitted. */
			adapter?: 'dynamodb'
			/** The table of the `'dynamodb'` adapter. */
			dynamodb: RateLimitDynamoDbOptions
	  }
	| {
			/** Storage adapter. */
			adapter: 'redis'
			/** The connection of the `'redis'` adapter. */
			redis: RateLimitRedisOptions
	  }
