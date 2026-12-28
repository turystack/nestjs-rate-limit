/** What one hit on a window answers. */
export type RateLimitHit = {
	/** Hits in the window, this one included. */
	count: number
	/** Milliseconds until the window ends and the count starts again. */
	remainingMilliseconds: number
}

/** Storage port of the rate limit: counting in a fixed window. */
export interface RateLimitStore {
	/**
	 * Counts one hit on `key`. The first one opens the window, which ends
	 * `windowMilliseconds` later whatever happens in between. The count and the
	 * time left are read in the same atomic step.
	 */
	hit(key: string, windowMilliseconds: number): Promise<RateLimitHit>
}
