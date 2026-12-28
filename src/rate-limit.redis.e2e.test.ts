import { describeRateLimitBehavior } from '@/rate-limit.behavior.fixture.js'
import { redisStorage } from '@/storage.fixture.js'

describeRateLimitBehavior(redisStorage)
