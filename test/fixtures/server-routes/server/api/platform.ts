import { defineEventHandler } from 'h3'
import { createServerStripe, useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event)
  await stripe.balance.retrieve()
  return { isShared: stripe === createServerStripe() }
})
