import { defineEventHandler } from 'h3'
import type { ServerStripe } from '@shooteger/nuxt-stripe'
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const stripe: ServerStripe = useServerStripe(event)
  const balance: ServerStripe.Balance = await stripe.balance.retrieve()

  return {
    object: balance.object,
    sameInstance: useServerStripe(event) === stripe,
    cached: event.context._stripe === stripe,
  }
})
