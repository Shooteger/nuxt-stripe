import { defineEventHandler } from 'h3'
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event)

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      currency: 'eur',
      amount: 2500,
      automatic_payment_methods: { enabled: true },
    })

    return {
      clientSecret: paymentIntent.client_secret,
      error: null,
    }
  } catch (e) {
    // The Stripe error stays in the server log: its message can name the request, the account and
    // a masked key. The browser gets a fixed text
    console.error('Could not create the PaymentIntent:', e instanceof Error ? e.message : e)
    return {
      clientSecret: null,
      error: 'Could not create the payment',
    }
  }
})
