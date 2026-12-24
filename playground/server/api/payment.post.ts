import { useServerStripe } from '#stripe/server'

// A direct charge: the payment belongs to the seller, the platform keeps a fee
export default defineEventHandler(async (event) => {
  const { stripeAccount } = requireSeller(event)
  if (!stripeAccount) throw createError({ statusCode: 409, statusMessage: 'The seller has no Stripe account yet' })

  const order = createOrder('postcard', stripeAccount)

  const intent = await useServerStripe(event, { stripeAccount }).paymentIntents.create({
    amount: order.amount,
    currency: order.currency,
    application_fee_amount: 100,
    automatic_payment_methods: { enabled: true },
    metadata: { orderId: order.id },
  })

  return { orderId: order.id, clientSecret: intent.client_secret, stripeAccount }
})
