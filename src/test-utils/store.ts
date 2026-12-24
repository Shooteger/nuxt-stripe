import type { StripeEventStore } from '../runtime/types'

let warned = false

/** An event store in the memory of one process. Only for tests and development */
export function createMemoryStripeEventStore(options: { leaseSeconds?: number } = {}): StripeEventStore {
  if (process.env.NODE_ENV === 'production' && !warned) {
    warned = true
    console.warn('[@shooteger/nuxt-stripe] createMemoryStripeEventStore is for tests and development: other processes do not see its events, and a restart loses them. Use a database in production.')
  }

  const lease = (options.leaseSeconds ?? 300) * 1000
  const claims = new Map<string, { token: string, done: boolean, leasedUntil: number }>()

  return {
    async claim({ key, token }) {
      const current = claims.get(key)
      if (current?.done) return 'done'
      if (current && current.leasedUntil > Date.now()) return 'busy'
      claims.set(key, { token, done: false, leasedUntil: Date.now() + lease })
      return 'run'
    },
    async complete({ key, token }) {
      const current = claims.get(key)
      if (current?.token === token) current.done = true
    },
    async release({ key, token }) {
      const current = claims.get(key)
      if (current?.token === token && !current.done) claims.delete(key)
    },
  }
}
