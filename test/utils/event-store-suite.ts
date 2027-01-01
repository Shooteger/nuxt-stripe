import { describe, expect, it } from 'vitest'
import type { StripeEventClaim, StripeEventStore } from '../../src/runtime/types'

const LEASE_SECONDS = 1

function delivery(id: string, source = 'platform'): StripeEventClaim {
  return {
    key: `${source}:${id}`,
    token: crypto.randomUUID(),
    id,
    type: 'payment_intent.succeeded',
    account: undefined,
    source,
    livemode: false,
    payload: JSON.stringify({ id, object: 'event' }),
  }
}

/** The rules for every event store. `createStore` returns stores that share their events */
export function runEventStoreSuite(name: string, createStore: (leaseSeconds: number) => StripeEventStore | Promise<StripeEventStore>) {
  describe(name, () => {
    const newId = () => `evt_${crypto.randomUUID().replaceAll('-', '')}`
    const leaseEnds = () => new Promise(resolve => setTimeout(resolve, LEASE_SECONDS * 1000 + 200))

    async function claimInParallel(store: StripeEventStore, id: string) {
      const deliveries = Array.from({ length: 30 }, () => delivery(id))
      const results = await Promise.all(deliveries.map(event => store.claim(event)))
      const winners = deliveries.filter((_, i) => results[i] === 'run')
      expect(results.filter(result => result === 'busy')).toHaveLength(29)
      expect(winners).toHaveLength(1)
      return winners[0]!
    }

    it('runs one of 30 parallel deliveries, and again only one after the lease', async () => {
      const store = await createStore(LEASE_SECONDS)
      const id = newId()

      const first = await claimInParallel(store, id)
      await leaseEnds()
      const second = await claimInParallel(store, id)

      expect(second.token).not.toBe(first.token)
    })

    it('answers done after complete, also when the lease is over', async () => {
      const store = await createStore(LEASE_SECONDS)
      const event = delivery(newId())

      await store.claim(event)
      await store.complete(event)
      expect(await store.claim(delivery(event.id))).toBe('done')

      await leaseEnds()
      expect(await store.claim(delivery(event.id))).toBe('done')
    })

    it('runs again after release', async () => {
      const store = await createStore(300)
      const event = delivery(newId())

      await store.claim(event)
      await store.release(event, new Error('handler failed'))

      expect(await store.claim(delivery(event.id))).toBe('run')
    })

    it('ignores complete and release of a delivery that lost its lease', async () => {
      const store = await createStore(LEASE_SECONDS)
      const late = delivery(newId())
      const owner = delivery(late.id)
      await store.claim(late)
      await leaseEnds()
      expect(await store.claim(owner)).toBe('run')

      await store.complete(late)
      expect(await store.claim(delivery(late.id))).toBe('busy')
      await store.release(late, new Error('too late'))
      expect(await store.claim(delivery(late.id))).toBe('busy')

      await store.complete(owner)
      await store.release(late, new Error('too late'))
      expect(await store.claim(delivery(late.id))).toBe('done')
    })

    it('ignores release after complete', async () => {
      const store = await createStore(300)
      const event = delivery(newId())
      await store.claim(event)
      await store.complete(event)

      await store.release(event, new Error('too late'))

      expect(await store.claim(delivery(event.id))).toBe('done')
    })

    it('keeps the same event id of two sources apart', async () => {
      const store = await createStore(300)
      const id = newId()
      const platform = delivery(id, 'platform')

      expect(await store.claim(platform)).toBe('run')
      expect(await store.claim(delivery(id, 'connect'))).toBe('run')

      await store.complete(platform)
      expect(await store.claim(delivery(id, 'connect'))).toBe('busy')
    })
  })
}
