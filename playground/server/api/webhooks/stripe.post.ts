import { defineStripeWebhook, getStripeAccountState } from '#stripe/server'
import type { ServerStripe, StripeWebhookContext } from '#stripe/server'

function onCheckout({ data: { object: session } }: { data: { object: ServerStripe.Checkout.Session } }, { account }: StripeWebhookContext) {
  // Some payment methods confirm later, then `async_payment_succeeded` follows
  if (session.payment_status !== 'paid') return
  payOrder(session.metadata?.orderId, { account, amount: session.amount_total, currency: session.currency })
}

export default defineStripeWebhook({
  secrets: ['platform', 'connect'],
  store: eventStore,
  on: {
    'checkout.session.completed': onCheckout,
    'checkout.session.async_payment_succeeded': onCheckout,

    'payment_intent.succeeded': ({ data: { object: intent } }, { account }) => {
      payOrder(intent.metadata.orderId, { account, amount: intent.amount_received, currency: intent.currency })
    },

    'account.updated': ({ data: { object } }, { account }) => {
      const seller = findSellerByAccount(account)
      if (seller) seller.state = getStripeAccountState(object)
    },
  },
})
