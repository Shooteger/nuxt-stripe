import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  on: { 'invoice.paid': () => {} },
})
