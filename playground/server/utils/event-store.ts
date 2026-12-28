import { createMemoryStripeEventStore } from '../../../src/test-utils/store'

// Your app imports this from '@shooteger/nuxt-stripe/test-utils', and only in development and tests.
// In production, use a store in your database: docs/webhooks.md
export const eventStore = createMemoryStripeEventStore()
