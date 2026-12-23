import { defineEventHandler } from 'h3'
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event)

  // Never log the instance itself: stripe < 23.3 prints the secret key with it
  return {
    version: stripe.VERSION,
    message: 'The Stripe server instance is ready',
  }
})
