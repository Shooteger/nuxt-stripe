# Event store with Redis

Stripe can send the same event more than once, also at the same time. With a `store`, `defineStripeWebhook` runs your handler for one delivery only and answers the others itself.

The guarantee is **at least once**: when the server dies after your handler has done its work and before the event is marked as done, the handler runs again. So write handlers that can run twice. When your orders are in Postgres anyway, use the [Postgres store](./event-store-postgres.md): it needs no second system.

## Store

`command` sends one Redis command. It is the only thing the store needs from your Redis client.

```ts
// file: server/utils/redisEventStore.ts
import type { StripeEventStore } from '@shooteger/nuxt-stripe'

type Command = (args: string[]) => Promise<unknown>

const KEEP_SECONDS = 30 * 24 * 60 * 60

// Scripts, so nobody else can take the claim between the check of the token and the write
const COMPLETE = `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[1], 'done', 'EX', ARGV[2]) end`
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('del', KEYS[1]) end`

export function redisEventStore(command: Command, leaseSeconds = 300): StripeEventStore {
  const redisKey = (key: string) => `stripe-event:${key}`

  return {
    async claim({ key, token }) {
      if (await command(['SET', redisKey(key), token, 'NX', 'EX', String(leaseSeconds)])) return 'run'
      return await command(['GET', redisKey(key)]) === 'done' ? 'done' : 'busy'
    },
    async complete({ key, token }) {
      await command(['EVAL', COMPLETE, '1', redisKey(key), token, String(KEEP_SECONDS)])
    },
    async release({ key, token }) {
      await command(['EVAL', RELEASE, '1', redisKey(key), token])
    },
  }
}
```

## Use it

With [`redis`](https://github.com/redis/node-redis):

```ts
// server/api/webhooks/stripe.post.ts
import { createClient } from 'redis'
import { defineStripeWebhook } from '#stripe/server'
import { redisEventStore } from '../../utils/redisEventStore'

const redis = createClient({ url: process.env.REDIS_URL })
redis.on('error', error => console.error('Redis:', error.message))
const connected = redis.connect()

export default defineStripeWebhook({
  secrets: ['platform'],
  store: redisEventStore(async (args) => {
    await connected
    return redis.sendCommand(args)
  }),
  on: {
    'payment_intent.succeeded': async (event) => {
      // …
    },
  },
})
```

With [`ioredis`](https://github.com/redis/ioredis), which connects by itself:

```ts
const redis = new Redis(process.env.REDIS_URL!)
const store = redisEventStore(([name, ...args]) => redis.call(name!, ...args))
```

Nothing to clean up: Redis removes finished events after 30 days. Stripe can send an event again for that long, when somebody resends it by hand.

## Good to know

- **Do not use a cache for this.** Set `maxmemory-policy noeviction` and turn on persistence. A finished event that Redis evicts or loses in a restart or failover runs again when Stripe repeats it.
- **Lease.** A delivery owns the event for 300 seconds. When the server dies in the handler, the next delivery after that time runs it. Pass a longer lease when a handler can take longer than that.
- **Several routes** can share one Redis. The key contains the name of the signing secret, so give each route its own secret name in `secrets`, also locally, and do not rename a secret while its events can still be sent again.
- **Tested with** Valkey 9.1, which is compatible with Redis 7.2, and the clients `redis` 6 and `ioredis` 6. Not tested with Redis itself, a cluster or a hosted service.
