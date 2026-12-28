import { defineStripeWebhook } from '#stripe/server'
import { createMemoryStripeEventStore } from '#test-utils'

export default defineStripeWebhook({
  secrets: ['connect'],
  store: createMemoryStripeEventStore(),
  on: {
    'payment_intent.succeeded': async (stripeEvent, { account, stripe }) => {
      const payment = await stripe.paymentIntents.retrieve(stripeEvent.data.object.id)
      const order = orders.get(payment.metadata.order!)
      if (order?.seller === account && order.amount === payment.amount) order.fulfilled++
    },
  },
})
