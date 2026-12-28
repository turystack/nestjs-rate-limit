# Rate-Limit

Distributed rate-limiting module with decorator support, on a DynamoDB table of its own (the default) or on Redis.

## Setup

Register the module **once** in the app root. Registration is global: domain services in monorepo libs just inject `RateLimitService` without importing anything.

```ts
import { ConfigModule, defineConfigSchema, envSchema } from '@turystack/nestjs-config'
import { RateLimitModule } from '@turystack/nestjs-rate-limit'

export const configSchema = defineConfigSchema({
  ...envSchema('DYNAMODB_TABLE_PREFIX'),
})

declare module '@turystack/nestjs-config' {
  interface ConfigSchemaRegistry {
    schema: typeof configSchema
  }
}

@Module({
  imports: [
    ConfigModule.register({ schema: configSchema }),
    RateLimitModule.register((config) => ({
      // dev-acme- → the table dev-acme-rate-limit, created from RATE_LIMIT_TABLE.
      dynamodb: { tablePrefix: config.get('DYNAMODB_TABLE_PREFIX') },
    })),
  ],
})
class AppModule {}
```

For Redis, `{ adapter: 'redis', redis: { url: config.get('REDIS_URL') } }`. The table and the limits of DynamoDB are in the README.

`register` also accepts a plain options object; the `(config) => options` form injects the `ConfigService` at boot.

## RateLimitService

Injectable service available after module registration.

```ts
import { RateLimitService } from '@turystack/nestjs-rate-limit'

class PaymentsService {
  constructor(private readonly rateLimitService: RateLimitService) {}

  async charge(userId: string) {
    await this.rateLimitService.consume(`charge:${userId}`, {
      limit: 5,
      window: 60_000,
    })

    // proceed with charge
  }
}
```

A refused call stays counted until the window ends, so two limits on one key
see each other's refusals: give each limit its own key.

Every call is one write to the storage, refused ones included. On DynamoDB one
key takes about 1000 of them per second before AWS throttles it, and each is
paid: this limits a person, never a flood. Raw volume is stopped at the edge —
the reverse proxy, the API gateway or a WAF.

### Methods

| Method | Signature | Description |
|---|---|---|
| `consume` | `consume(key: string, options: RateLimitOptions): Promise<void>` | Consume one unit; throws if limit exceeded |

## Decorator

### `@RateLimit(key, options)`

Enforces rate-limit before method execution. The key is a static string, or a resolver receiving the method arguments as a tuple. The tuple generic is optional — pass it when you want the arguments typed.

```ts
import { RateLimit } from '@turystack/nestjs-rate-limit'

class PaymentsService {
  @RateLimit(([userId]) => `charge:${userId}`, { limit: 5, window: 60_000 })
  async charge(userId: string) {
    // automatically rate-limited
  }

  // Optionally type the args tuple:
  @RateLimit<[string]>(([userId]) => `refund:${userId}`, { limit: 1, window: 60_000 })
  async refund(userId: string) {}
}
```

## Types

```ts
type RateLimitOptions = {
  limit: number   // Max requests within window
  window: number  // Time window in ms
}

type RateLimitModuleOptions =
  | {
      adapter?: 'dynamodb' // the default
      dynamodb: {
        tablePrefix: string // or tableName, the whole name
        region?: string
        endpoint?: string // a local emulator only
        client?: DynamoDBClient
        now?: () => number // the clock, epoch milliseconds
      }
    }
  | { adapter: 'redis'; redis: { url: string } }
```

## Errors

| Error | HTTP | `code` | Description |
|---|---|---|---|
| `RateLimitExceededError` | 429 | `rate_limit.exceeded` | Thrown when limit is exceeded within the window |

`RateLimitExceededError` is a `TooManyRequestsError` from
`@turystack/exceptions`. An endpoint that lets it through answers

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 19

{ "status_code": 429, "code": "rate_limit.exceeded", "message": "Too many requests. Try again later.",
  "retry_after": 19, "retry_at": "2026-12-08T20:00:19.000Z" }
```

`retry_after` is the whole seconds until the window frees a slot (rounded up)
and `retry_at` the same instant; both come from `retryAfter()` of
`@turystack/exceptions`, and `AppErrorTransform` of `@turystack/nestjs-server`
writes `retry_after` as the `Retry-After` header, which `Server.create`
exposes to a cross-origin client. The count and the end of the window are read
in the same atomic step, so the wait is always the one of the window that
refused: rounded up, at least one second, at most the whole window.
`new RateLimitExceededError(key)` without the second argument, or with one that
is no number of seconds (`NaN`, negative), still answers its 429 without a wait.

`error.key` is the key in full (`login:bia@acme.com`) and `error.limiter` is the limit's name — what comes before the first `:` (`login`). Both are plain fields of the error: `AppErrorTransform` writes them to the log line (`key`, `limiter`; log keys are snake_case), and neither reaches the body.
