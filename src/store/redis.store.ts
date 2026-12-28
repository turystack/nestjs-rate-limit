import { RATE_LIMIT_REDIS_PREFIX } from '@/rate-limit.constants.js'

import type { RateLimitHit, RateLimitStore } from '@/store/rate-limit.store.js'

/**
 * Counts and gives the window its end in one step, and answers the count and
 * the milliseconds left. Split in two commands, a crash between them would
 * leave a counter with no expiry: a key refused forever. `PTTL` answers -1 for
 * a key with no expiry, so the hit that finds none opens the window.
 */
const HIT = `
	local count = redis.call('INCR', KEYS[1])
	local remaining = redis.call('PTTL', KEYS[1])
	if remaining < 0 then
		redis.call('PEXPIRE', KEYS[1], ARGV[1])
		remaining = tonumber(ARGV[1])
	end
	return { count, remaining }
`

/** The part of an `ioredis` client the store uses. */
export type RateLimitRedisClient = {
	eval(
		script: string,
		numberOfKeys: number,
		...keysAndArguments: string[]
	): Promise<unknown>
}

/**
 * {@link RateLimitStore} on one Redis or Valkey server: one counter per key,
 * under `rate-limit:`, that the server itself expires.
 */
export class RedisRateLimitStore implements RateLimitStore {
	constructor(private readonly client: RateLimitRedisClient) {}

	async hit(key: string, windowMilliseconds: number): Promise<RateLimitHit> {
		const [count, remainingMilliseconds] = (await this.client.eval(
			HIT,
			1,
			`${RATE_LIMIT_REDIS_PREFIX}${key}`,
			String(windowMilliseconds),
		)) as [
			number,
			number,
		]

		return {
			count: Number(count),
			remainingMilliseconds: Number(remainingMilliseconds),
		}
	}
}
