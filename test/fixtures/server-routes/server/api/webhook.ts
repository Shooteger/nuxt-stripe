import { defineStripeWebhook, retryLater } from '#stripe/server'
import { createMemoryStripeEventStore } from '../../../../../src/test-utils'
import { log } from '../utils/log'

// An order of a shop that is paid on its connected account
const orders: Record<string, { account: string, amount: number }> = { order_1: { account: 'acct_shop', amount: 1000 } }

export default defineStripeWebhook({
  secrets: ['platform', 'connect'],
  store: createMemoryStripeEventStore(),
  on: {
    'payment_intent.succeeded': async (stripeEvent, { account, source, stripe, platform, event }) => {
      const payment = stripeEvent.data.object
      const order = orders[payment.metadata.order!]
      const isPaid = !!order && order.account === account && order.amount === payment.amount
      await stripe.paymentIntents.retrieve(payment.id)
      log.push(['handler', { isPaid, account, source, isPlatform: stripe === platform, hasEvent: 'context' in event }])
    },
    'payment_intent.processing': () => {
      throw retryLater('not yet')
    },
    'payment_intent.payment_failed': () => {
      throw Object.assign(new Error('handler failed'), { statusCode: 404, data: { customer: 'buyer@example.com' } })
    },
    'v2.core.account[requirements].updated': async (stripeEvent, { account, stripe }) => {
      const related = await stripeEvent.fetchRelatedObject()
      await stripe.balance.retrieve()
      log.push(['handler', { account, related: related.id }])
    },
  },
})
