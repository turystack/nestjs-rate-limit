import { Inject, Injectable } from '@nestjs/common'

import { RATE_LIMIT_STORE } from '@/rate-limit.constants.js'
import { RateLimitExceededError } from '@/rate-limit.errors.js'
import type { RateLimitOptions } from '@/rate-limit.types.js'

import type { RateLimitStore } from '@/store/rate-limit.store.js'

/**
 * Service for enforcing distributed rate-limits on the storage of the
 * module: DynamoDB by default, Redis as an option.
 *
 * @example
 * ```ts
 * import { RateLimitService } from '@turystack/nestjs-rate-limit'
 *
 * @Injectable()
 * class PaymentsService {
 *   constructor(private readonly rateLimit: RateLimitService) {}
 *
 *   async charge(userId: string) {
 *     await this.rateLimit.consume(`charge:${userId}`, { limit: 5, window: 60_000 })
 *     // proceed with charge
 *   }
 * }
 * ```
 */
@Injectable()
export class RateLimitService {
	constructor(
		@Inject(RATE_LIMIT_STORE)
		private readonly store: RateLimitStore,
	) {}

	/**
	 * Consumes one unit from the rate-limit bucket for the given key.
	 *
	 * Fixed window: the first call opens it, and later calls, including the
	 * rejected ones, do not push its end further away. Counting the call and
	 * reading when the window ends are one atomic step, so the wait always
	 * belongs to the window that refused. A refused call stays counted: it is
	 * over the limit already, and the count starts again with the next window.
	 *
	 * The error carries the seconds until the window frees a slot
	 * (`retry_after` on the body and the `Retry-After` header), rounded up and
	 * at least one: refusing with a wait of zero would contradict itself.
	 *
	 * @throws {RateLimitExceededError} If the limit has been exceeded within the window.
	 */
	async consume(key: string, options: RateLimitOptions): Promise<void> {
		const isWindow = Number.isFinite(options.window) && options.window > 0

		// A window that never ends would refuse the caller forever.
		if (!isWindow) {
			throw new RangeError(
				`[RateLimitModule] window must be a positive number of milliseconds, got ${options.window}`,
			)
		}

		const { count, remainingMilliseconds } = await this.store.hit(
			key,
			Math.ceil(options.window),
		)

		if (count <= options.limit) {
			return
		}

		// Never past the window: with DynamoDB the end comes from the clock of
		// the process that opened it, which may run ahead of this one.
		const wait = Math.min(remainingMilliseconds, options.window)

		throw new RateLimitExceededError(key, Math.max(1, Math.ceil(wait / 1000)))
	}
}
