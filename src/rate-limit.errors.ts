import { retryAfter, TooManyRequestsError } from '@turystack/exceptions'

/**
 * Thrown when the rate-limit for a given key has been exceeded within the time
 * window. HTTP 429, code `rate_limit.exceeded`, serialized by
 * `AppErrorTransform` as `{ status_code: 429, code: 'rate_limit.exceeded',
 * message, retry_after, retry_at }` — with `retry_after` also written as the
 * `Retry-After` header.
 *
 * `retryAfterSeconds` is how long until the window frees a slot;
 * `RateLimitService` always passes it. Without it, or with a value that is no
 * number of seconds (`NaN`, negative), the body carries no wait, as before.
 *
 * `key` is the key in full (`login:bia@acme.com`) and `limiter` names the
 * limit (`login`): plain fields, so `AppErrorTransform` writes them to the
 * log line (`key`, `limiter`); neither reaches the API body.
 */
export class RateLimitExceededError extends TooManyRequestsError {
	static readonly code = 'rate_limit.exceeded'

	override readonly name = 'RateLimitExceededError'

	/**
	 * What comes before the first `:` of the key (`login`) — for the log line,
	 * not the API body; `undefined` for a key without `:`.
	 */
	readonly limiter?: string

	/** The key, in full — for the log line, not the API body. */
	readonly key: string

	constructor(key: string, retryAfterSeconds?: number) {
		// A wait that is no number of seconds (`NaN`, negative) is left out: the
		// refusal still answers its 429, never a 500 from building it.
		const isWait =
			typeof retryAfterSeconds === 'number' &&
			Number.isFinite(retryAfterSeconds) &&
			retryAfterSeconds >= 0

		super(
			'Too many requests. Try again later.',
			isWait ? retryAfter(retryAfterSeconds) : undefined,
			RateLimitExceededError.code,
		)
		this.key = key

		const separator = key.indexOf(':')

		if (separator > 0) {
			this.limiter = key.slice(0, separator)
		}
	}
}
