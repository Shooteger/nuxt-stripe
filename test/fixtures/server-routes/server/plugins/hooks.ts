import { createServerStripe } from '#stripe/server'
import { log } from '../utils/log'

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('stripe:client', ({ stripeAccount }) => void log.push(['stripe:client', { stripeAccount }]))
  nitro.hooks.hook('stripe:request', payload => void log.push(['stripe:request', payload]))
  nitro.hooks.hook('stripe:webhook', payload => void log.push(['stripe:webhook', payload]))
  nitro.hooks.hook('stripe:webhook:error', ({ error, ...payload }) => void log.push(['stripe:webhook:error', { ...payload, error: String(error) }]))

  createServerStripe()
})
