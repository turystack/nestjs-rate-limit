import { expect, it, vi } from 'vitest'

import { RedisRateLimitStore } from '@/store/redis.store.js'

it('counts and reads the end of the window in one script, under the prefix', async () => {
	const client = {
		eval: vi.fn(async () => [
			3,
			1_200,
		]),
	}

	expect(await new RedisRateLimitStore(client).hit('login:ana', 5_000)).toEqual(
		{
			count: 3,
			remainingMilliseconds: 1_200,
		},
	)
	expect(client.eval).toHaveBeenCalledTimes(1)
	expect(client.eval).toHaveBeenCalledWith(
		expect.stringContaining('PEXPIRE'),
		1,
		'rate-limit:login:ana',
		'5000',
	)
})
