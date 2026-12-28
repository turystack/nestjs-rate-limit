<div align="center">
  <a href="https://tury.dev"><img src="https://tury.dev/logo.svg" alt="Turystack" width="88" height="88" /></a>
  <h1>@turystack/nestjs-rate-limit</h1>
  <p>Distributed rate limits for NestJS, on DynamoDB or Redis.</p>
  <p>
    <a href="https://www.npmjs.com/package/@turystack/nestjs-rate-limit"><img src="https://img.shields.io/npm/v/@turystack/nestjs-rate-limit" alt="npm version" /></a>
    <a href="https://github.com/turystack/nestjs-rate-limit/actions/workflows/typecheck.yml"><img src="https://github.com/turystack/nestjs-rate-limit/actions/workflows/typecheck.yml/badge.svg?branch=main" alt="Typecheck and Lint" /></a>
    <a href="https://github.com/turystack/nestjs-rate-limit/actions/workflows/tests.yml"><img src="https://github.com/turystack/nestjs-rate-limit/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests" /></a>
    <a href="https://github.com/turystack/nestjs-rate-limit/actions/workflows/build.yml"><img src="https://github.com/turystack/nestjs-rate-limit/actions/workflows/build.yml/badge.svg?branch=main" alt="Build" /></a>
    <a href="https://github.com/turystack/nestjs-rate-limit/actions/workflows/tests.yml"><img src="https://img.shields.io/badge/coverage-%E2%89%A585%25%20per%20file-brightgreen" alt="Coverage of at least 85% in every file" /></a>
    <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript" /></a>
    <a href="https://github.com/turystack/nestjs-rate-limit/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://tury.dev/libs/nestjs-rate-limit">Documentation</a> ·
    <a href="https://www.npmjs.com/package/@turystack/nestjs-rate-limit">npm</a> ·
    <a href="https://github.com/turystack/nestjs-rate-limit/issues">Issues</a>
  </p>
</div>

## What it solves

Distributed rate limiting for NestJS on a DynamoDB table of its own, the default, or on Redis.

- **One count across every instance** of the app.
- **Any key:** a person, an address, an operation.
- **A 429 with the wait:** the error carries how long until the next try.
- **A service or a decorator**, on the same options.

## Installation

```bash
pnpm add @turystack/nestjs-rate-limit
```

### Peer dependencies

The host application provides these:

```bash
pnpm add @nestjs/common @nestjs/core @turystack/exceptions @turystack/nestjs-config reflect-metadata
```

Plus the package of the adapter it uses, loaded only by that adapter:

```bash
pnpm add @aws-sdk/client-dynamodb # adapter 'dynamodb', the default
pnpm add ioredis                  # adapter 'redis'
```

## Example

```ts
import { Injectable, Module } from '@nestjs/common'
import { RateLimit, RateLimitModule } from '@turystack/nestjs-rate-limit'

@Injectable()
export class PaymentService {
  @RateLimit<[string]>(([user_id]) => `charge:${user_id}`, {
    limit: 5,
    window: 60_000, // milliseconds
  })
  async charge(user_id: string) {
    return { user_id }
  }
}

@Module({
  imports: [
    RateLimitModule.register({ dynamodb: { tablePrefix: 'dev-acme-' } }), // the table dev-acme-rate-limit
  ],
  providers: [PaymentService],
})
export class AppModule {}
```

## Adapters

```ts
RateLimitModule.register((config) => ({
  dynamodb: { tablePrefix: config.get('DYNAMODB_TABLE_PREFIX') }, // dev-acme- → dev-acme-rate-limit
}))

RateLimitModule.register((config) => ({
  adapter: 'redis',
  redis: { url: config.get('REDIS_URL') },
}))
```

`dynamodb` takes `tableName` in place of `tablePrefix` for a table named another way, and also `region`, `endpoint` (a local emulator), a `client` of your own and `now`, the clock every window is written and checked with. On Redis, which has no tables, every key is under `rate-limit:`. One behaviour suite runs on both.

## Table

The library has a table of its own, `<stage>-<project>-rate-limit`. No other library reads or writes it.

| Part | Value |
|---|---|
| Partition key | `pk` (S), no sort key |
| Billing | on-demand |
| TTL attribute | `expires_at` (N, epoch **seconds**) |
| Item | `pk` (the key, or its SHA-256 over 2048 bytes), `count`, `valid_until` (N, epoch ms), `expires_at` |

Whoever creates it reads the definition from `@turystack/nestjs-rate-limit/table`, an entry that loads neither Nest nor the AWS SDK:

```ts
import { RATE_LIMIT_TABLE, rateLimitTableName } from '@turystack/nestjs-rate-limit/table'

new aws.dynamodb.Table('RateLimit', {
  attributes: [{ name: RATE_LIMIT_TABLE.partitionKey, type: 'S' }],
  billingMode: RATE_LIMIT_TABLE.billingMode,
  hashKey: RATE_LIMIT_TABLE.partitionKey,
  name: rateLimitTableName(`${stage}-${project}-`),
  ttl: { attributeName: RATE_LIMIT_TABLE.ttlAttribute, enabled: true },
})
```

At boot the module reads one key of the table. When the table is missing, the application does not start, and the error has the two `aws dynamodb` commands that create it. The role needs `GetItem` and `UpdateItem`.

AWS deletes an expired item days after its time. The count never waits for it: the end of the window is compared with the clock inside the condition of the write.

## Limits of DynamoDB

- **Every call is one write**, refused ones included — two on the call that finds the last window over — and one key takes about 1000 of them per second. This limits a person across several processes; a flood is stopped at the edge, by the proxy, the API gateway or a WAF, before it is paid for.
- **Slower than Redis**: a few milliseconds per call, over HTTP, against well under one.
- **Clocks**: the end of a window is written by one process and read by another, so it is as exact as their clocks agree.
- **A hit may count twice** when the network loses an answer and the SDK sends it again.

Switch to Redis when one of these was measured as the problem, not expected: until then it is one more service to run, secure and pay for.

`window` is exact: a value that is no positive number throws a `RangeError`.

## Documentation

Options, API reference and examples:

**https://tury.dev/libs/nestjs-rate-limit**

## Development

```bash
pnpm install
pnpm typecheck
pnpm check
pnpm test
pnpm services:up && pnpm test:e2e # Valkey and DynamoDB Local, in Docker
pnpm build
```

## License

[MIT](https://github.com/turystack/nestjs-rate-limit/blob/main/LICENSE) © Turystack
