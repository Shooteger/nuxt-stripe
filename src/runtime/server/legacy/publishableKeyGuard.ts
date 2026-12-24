import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'
import { assertNoPublicSecret, guardRuntimeConfig } from '../guard'

export default defineNitroPlugin((nitroApp) => {
  guardRuntimeConfig(useRuntimeConfig())

  // Nitro 2 applies the environment again for every request. It can differ from the one at startup:
  // Cloudflare Workers only have it during a request, and a server plugin can load it later
  nitroApp.hooks.hook('render:before', ({ event }) => assertNoPublicSecret(useRuntimeConfig(event)))
})
