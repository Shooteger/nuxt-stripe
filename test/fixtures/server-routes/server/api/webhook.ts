import { defineStripeWebhook, retryLater } from '#stripe/server'
import type { StripeEventStore } from '#stripe/server'
import { log } from '../utils/log'

const claims = new Map<string, string>()
const store: StripeEventStore = {
  async claim({ key, token }) {
    const state = claims.get(key)
    if (!state) claims.set(key, token)
    return state ? state === 'done' ? 'done' : 'busy' : 'run'
  },
  async complete({ key }) {
    claims.set(key, 'done')
  },
  async release({ key }) {
    claims.delete(key)
  },
}

// An order of a shop that is paid on its connected account
const orders: Record<string, { account: string, amount: number }> = { order_1: { account: 'acct_shop', amount: 1000 } }

export default defineStripeWebhook({
  secrets: ['platform', 'connect'],
  store,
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
