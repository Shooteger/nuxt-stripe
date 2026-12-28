import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'payment_intent.succeeded': (event, { account }) => {
      console.log(event.data.object.id, account)
    },
  },
})
