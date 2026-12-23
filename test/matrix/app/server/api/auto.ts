import { defineEventHandler } from 'h3'

// No import: useServerStripe is an auto-import on every host
export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event)
  const balance = await stripe.balance.retrieve()

  return {
    object: balance.object,
    sameInstance: useServerStripe(event) === stripe,
    cached: event.context._stripe === stripe,
  }
})
