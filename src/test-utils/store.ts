import type { StripeEventStore } from '../runtime/types'

/** An event store in the memory of one process. Only for tests and development */
export function createMemoryStripeEventStore(_options?: { leaseSeconds?: number }): StripeEventStore {
  throw new Error('not implemented')
}
