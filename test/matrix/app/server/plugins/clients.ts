import { clients } from '../utils/clients'

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('stripe:client', ({ stripeAccount }) => void clients.push(stripeAccount))
})
