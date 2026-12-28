import {
	type DynamicModule,
	Inject,
	Injectable,
	Module,
	type OnModuleDestroy,
} from '@nestjs/common'
import { ConfigService } from '@turystack/nestjs-config'

import {
	RATE_LIMIT_MODULE_OPTIONS,
	RATE_LIMIT_STORAGE,
	RATE_LIMIT_STORE,
} from '@/rate-limit.constants.js'
import { RateLimitService } from '@/rate-limit.service.js'
import type { RateLimitModuleOptions } from '@/rate-limit.types.js'

import {
	openRateLimitStorage,
	type RateLimitStorage,
} from '@/store/rate-limit.storage.js'

/**
 * Closes the connection the module opened when the application closes: open, it
 * keeps a seed or a job from ever exiting.
 */
@Injectable()
export class RateLimitConnectionCloser implements OnModuleDestroy {
	constructor(
		@Inject(RATE_LIMIT_STORAGE)
		private readonly storage: RateLimitStorage,
	) {}

	async onModuleDestroy(): Promise<void> {
		await this.storage.close()
	}
}

@Module({})
export class RateLimitModule {
	/**
	 * Registers the rate limiter globally, on a storage of its own: the DynamoDB table
	 * `RATE_LIMIT_TABLE` describes, or a Redis. The application does not start when
	 * the table is missing. Register it once, in the app root.
	 *
	 * Accepts a plain options object or a `(config) => options` factory that
	 * receives the `ConfigService` from `@turystack/nestjs-config` at boot
	 * (requires `ConfigModule` to be registered).
	 */
	static register(
		options:
			| RateLimitModuleOptions
			| ((config: ConfigService) => RateLimitModuleOptions),
	): DynamicModule {
		return {
			exports: [
				RateLimitService,
				RATE_LIMIT_STORE,
			],
			global: true,
			module: RateLimitModule,
			providers: [
				RateLimitService,
				RateLimitConnectionCloser,
				{
					inject: [
						{
							optional: true,
							token: ConfigService,
						},
					],
					provide: RATE_LIMIT_MODULE_OPTIONS,
					useFactory: (config?: ConfigService) =>
						RateLimitModule._resolveOptions(options, config),
				},
				{
					inject: [
						RATE_LIMIT_MODULE_OPTIONS,
					],
					provide: RATE_LIMIT_STORAGE,
					useFactory: openRateLimitStorage,
				},
				{
					inject: [
						RATE_LIMIT_STORAGE,
					],
					provide: RATE_LIMIT_STORE,
					useFactory: ({ store }: RateLimitStorage) => store,
				},
			],
		}
	}

	private static _resolveOptions(
		optionsOrFactory:
			| RateLimitModuleOptions
			| ((config: ConfigService) => RateLimitModuleOptions),
		config?: ConfigService,
	): RateLimitModuleOptions {
		if (typeof optionsOrFactory !== 'function') {
			// `register()` of 1.x had no options: Nest takes a provider that is
			// `undefined` for one that failed, and the reason would be lost.
			return optionsOrFactory ?? ({} as RateLimitModuleOptions)
		}

		if (!config) {
			throw new Error(
				'[RateLimitModule] register((config) => ...) requires ConfigModule (@turystack/nestjs-config) to be registered',
			)
		}

		return optionsOrFactory(config)
	}
}
