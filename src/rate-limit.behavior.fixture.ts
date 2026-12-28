import { randomUUID } from 'node:crypto'

import { Test, type TestingModule } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { RateLimitExceededError } from '@/rate-limit.errors.js'
import { RateLimitModule } from '@/rate-limit.module.js'
import { RateLimitService } from '@/rate-limit.service.js'
import type { RateLimitOptions } from '@/rate-limit.types.js'
import { type TestStorage, wait } from '@/storage.fixture.js'

/** Whether the call was let through; anything but a refusal is an error. */
async function isAllowed(
	moduleRef: TestingModule,
	key: string,
	options: RateLimitOptions,
): Promise<boolean> {
	try {
		await moduleRef.get(RateLimitService).consume(key, options)

		return true
	} catch (error) {
		if (error instanceof RateLimitExceededError) {
			return false
		}

		throw error
	}
}

/** Two instances of an app, each with its own services, one storage. */
export function describeRateLimitBehavior(storage: TestStorage): void {
	describe(`rate limit · ${storage.name}, two instances`, () => {
		let one: TestingModule
		let other: TestingModule
		let key: string

		const instance = async (): Promise<TestingModule> => {
			const moduleRef = await Test.createTestingModule({
				imports: [
					RateLimitModule.register(storage.options),
				],
			}).compile()

			return moduleRef.init().then(() => moduleRef)
		}
		const retryAfterOf = async (options: RateLimitOptions) => {
			const refusal = await other
				.get(RateLimitService)
				.consume(key, options)
				.catch((error: unknown) => error)

			expect(refusal).toBeInstanceOf(RateLimitExceededError)

			return (refusal as RateLimitExceededError).metadata?.retry_after
		}

		beforeAll(async () => {
			await storage.start()
			;[one, other] = await Promise.all([
				instance(),
				instance(),
			])
		}, 30_000)

		afterAll(async () => {
			await Promise.all([
				one?.close(),
				other?.close(),
			])
			await storage.stop()
		})

		beforeEach(() => {
			key = `sign-in:${randomUUID()}`
		})

		it('lets exactly the limit through out of 200 simultaneous calls', async () => {
			const options = {
				limit: 5,
				window: 60_000,
			}
			const allowed = await Promise.all(
				Array.from(
					{
						length: 200,
					},
					(_, index) => isAllowed(index % 2 ? one : other, key, options),
				),
			)

			expect(allowed.filter(Boolean)).toHaveLength(5)
		})

		it('lets exactly the limit through when 200 calls open the next window', async () => {
			const options = {
				limit: 5,
				window: 1_000,
			}
			const next = {
				...options,
				window: 60_000,
			}
			for (let call = 0; call < 8; call += 1) {
				await isAllowed(one, key, options)
			}
			await storage.advance(1_100)

			const allowed = await Promise.all(
				Array.from(
					{
						length: 200,
					},
					(_, index) => isAllowed(index % 2 ? one : other, key, next),
				),
			)

			expect(allowed.filter(Boolean)).toHaveLength(5)
			expect(await retryAfterOf(next)).toBeGreaterThan(55)
		})

		it('frees the caller when the window ends, even if it never stopped trying', async () => {
			const options = {
				limit: 2,
				window: 1_500,
			}
			const startedAt = Date.now()
			const allowedAt: number[] = []

			while (Date.now() - startedAt < 2_400) {
				if (await isAllowed(one, key, options)) {
					allowedAt.push(Date.now() - startedAt)
				}

				await wait(40)
			}

			expect(allowedAt).toHaveLength(4)
			expect(allowedAt[1]).toBeLessThan(500)
			expect(allowedAt[2]).toBeGreaterThanOrEqual(1_450)
		})

		it('tells the wait that is left, and honouring it is enough', async () => {
			const options = {
				limit: 1,
				window: 30_000,
			}
			await one.get(RateLimitService).consume(key, options)
			expect(await retryAfterOf(options)).toBe(30)

			const short = {
				limit: 1,
				window: 2_000,
			}
			key = `otp:${randomUUID()}`
			await one.get(RateLimitService).consume(key, short)
			await storage.advance(1_100)
			const retryAfter = await retryAfterOf(short)
			expect(retryAfter).toBe(1)

			await storage.advance(Number(retryAfter) * 1_000)
			expect(await isAllowed(other, key, short)).toBe(true)
		})

		it('counts each key on its own', async () => {
			const options = {
				limit: 1,
				window: 60_000,
			}

			expect(await isAllowed(one, `${key}:ana`, options)).toBe(true)
			expect(await isAllowed(one, `${key}:bia`, options)).toBe(true)
			expect(await isAllowed(other, `${key}:ana`, options)).toBe(false)
		})
	})
}
