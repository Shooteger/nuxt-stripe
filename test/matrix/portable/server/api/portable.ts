import { defineEventHandler } from 'nuxt/server'
import { useServerStripe } from '#stripe/server'

// Only copied into apps with Nuxt 4.6 or newer
export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event)
  const balance = await stripe.balance.retrieve()

  return {
    object: balance.object,
    sameInstance: useServerStripe(event) === stripe,
    cached: event.context._stripe === stripe,
  }
})
