import { defineEventHandler } from 'h3'
import { createServerStripe } from '#stripe/server'
import { clients } from '../utils/clients'

// The hook has to run before the client is handed out, not a tick later
export default defineEventHandler(() => {
  clients.length = 0
  createServerStripe({ stripeAccount: 'acct_1' })
  return { clients: [...clients] }
})
