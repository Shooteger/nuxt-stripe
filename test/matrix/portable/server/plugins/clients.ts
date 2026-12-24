import { useServerHooks } from 'nuxt/server'
import { clients } from '../utils/clients'

// Replaces the plugin of the app, which only works with Nitro 2
export default () => {
  useServerHooks().hook('stripe:client', ({ stripeAccount }) => void clients.push(stripeAccount))
}
