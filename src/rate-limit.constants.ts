/** DI token for the resolved {@link RateLimitModuleOptions}. */
export const RATE_LIMIT_MODULE_OPTIONS = Symbol('RATE_LIMIT_MODULE_OPTIONS')

/** DI token for the open {@link RateLimitStorage}: the store and its connection. */
export const RATE_LIMIT_STORAGE = Symbol('RATE_LIMIT_STORAGE')

/** DI token for the active {@link RateLimitStore}. */
export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE')

/** Storage used when the options name no adapter. */
export const RATE_LIMIT_DEFAULT_ADAPTER = 'dynamodb'

/** Prefix of every key of the rate limit on Redis, which has no tables. */
export const RATE_LIMIT_REDIS_PREFIX = 'rate-limit:'
