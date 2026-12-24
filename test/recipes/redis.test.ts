import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runEventStoreSuite } from '../utils/event-store-suite'
import { importClient, readRecipe } from './recipe'

const url = process.env.TEST_REDIS_URL
const recipe = readRecipe('event-store-redis')

type Command = (args: string[]) => Promise<unknown>

describe.skipIf(!url)('Redis recipe', () => {
  let command: { redis: Command, ioredis: Command }
  let close: () => Promise<unknown>

  beforeAll(async () => {
    const redis = (await importClient('redis')).createClient({ url })
    await redis.connect()
    const ioredis = new (await importClient('ioredis')).Redis(url)

    command = {
      redis: args => redis.sendCommand(args),
      ioredis: ([name, ...args]) => ioredis.call(name, ...args),
    }
    close = () => Promise.all([redis.close(), ioredis.quit()])
  })
  afterAll(() => close?.())

  for (const client of ['redis', 'ioredis'] as const) {
    runEventStoreSuite(`redisEventStore with ${client}`, async leaseSeconds =>
      (await recipe.store('redisEventStore'))(command[client], leaseSeconds))
  }

  it('lets Redis remove events: after the lease, and 30 days after they are done', async () => {
    const store = (await recipe.store('redisEventStore'))(command.redis, 300)
    const event = { key: `platform:evt_${crypto.randomUUID()}`, token: crypto.randomUUID() } as never as Parameters<typeof store.claim>[0]
    const secondsLeft = () => command.redis(['TTL', `stripe-event:${event.key}`]) as Promise<number>

    await store.claim(event)
    expect(await secondsLeft()).toBeGreaterThan(290)
    expect(await secondsLeft()).toBeLessThanOrEqual(300)

    await store.complete(event)
    expect(await secondsLeft()).toBeGreaterThan(30 * 86400 - 10)
  })
})
