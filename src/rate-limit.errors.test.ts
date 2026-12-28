import { stripVTControlCharacters } from 'node:util'

import type { ArgumentsHost } from '@nestjs/common'
import { AppErrorTransform } from '@turystack/nestjs-server'
import { describe, expect, it, vi } from 'vitest'

import { RateLimitExceededError } from '@/rate-limit.errors.js'

/**
 * The body the real `AppErrorTransform` of `@turystack/nestjs-server` writes
 * for `error` — the wire, not the instance — and what Nest's logger wrote
 * while it did.
 */
function answer(error: Error): {
	body: unknown
	headers: Record<string, string>
	log: string
} {
	let body: unknown
	const written: string[] = []
	const capture = (chunk: unknown) => {
		written.push(String(chunk))

		return true
	}
	const response = {
		headers: {} as Record<string, string>,
		headersSent: false,
		json(sent: unknown) {
			body = sent
			return response
		},
		setHeader(name: string, value: string) {
			response.headers[name] = value
		},
		status() {
			return response
		},
	}
	vi.spyOn(process.stdout, 'write').mockImplementation(capture)
	vi.spyOn(process.stderr, 'write').mockImplementation(capture)

	new AppErrorTransform().catch(error, {
		switchToHttp: () => ({
			getResponse: () => response,
		}),
	} as unknown as ArgumentsHost)

	vi.restoreAllMocks()

	return {
		body,
		headers: response.headers,
		log: stripVTControlCharacters(written.join('')),
	}
}

describe('RateLimitExceededError on the wire', () => {
	it('answers status_code, code and message — snake_case, no limiter or key', () => {
		const { body } = answer(new RateLimitExceededError('login:bia@acme.com'))

		expect(body).toEqual({
			code: 'rate_limit.exceeded',
			message: 'Too many requests. Try again later.',
			status_code: 429,
		})
		expect(body).not.toHaveProperty('statusCode')
		expect(JSON.stringify(body)).not.toContain('bia@acme.com')
	})
	it('logs the key in full and the limiter, snake_case', () => {
		const { log } = answer(new RateLimitExceededError('login:bia@acme.com'))

		expect(log).toContain("key: 'login:bia@acme.com'")
		expect(log).toContain("limiter: 'login'")
		expect(log).not.toContain('key_digest')
	})
	it('answers the wait in the body and as Retry-After when it has one', () => {
		const { body, headers } = answer(
			new RateLimitExceededError('login:bia@acme.com', 19),
		)

		expect(body).toMatchObject({
			code: 'rate_limit.exceeded',
			retry_after: 19,
			status_code: 429,
		})
		expect(typeof (body as Record<string, unknown>).retry_at).toBe('string')
		expect(headers).toEqual({
			'Retry-After': '19',
		})
	})
	it('answers no wait and no header when built without one', () => {
		const { body, headers } = answer(new RateLimitExceededError('login:x'))

		expect(body).not.toHaveProperty('retry_after')
		expect(headers).toEqual({})
	})
	it('answers its 429 without a wait when the wait is no number of seconds', () => {
		for (const wait of [
			Number.NaN,
			-1,
			Number.POSITIVE_INFINITY,
		]) {
			const { body, headers } = answer(new RateLimitExceededError('k', wait))

			expect(body).toMatchObject({
				code: 'rate_limit.exceeded',
				status_code: 429,
			})
			expect(body).not.toHaveProperty('retry_after')
			expect(headers).toEqual({})
		}
	})
})
