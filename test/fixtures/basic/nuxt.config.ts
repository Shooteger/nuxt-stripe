import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  ssr: true,
  modules: [
    '../../../src/module',
  ],
  alias: {
    // Type-only: lets server/utils/typed.ts import the package like an app does, checked against
    // the built declarations (dist/types.d.mts, run `nuxt-module-build build` first)
    '@shooteger/nuxt-stripe': fileURLToPath(new URL('../../../dist/types.d.mts', import.meta.url)),
  },
  stripe: {
    client: {
      publishableKey: 'pk_test123',
    },
    server: {
      secretKey: 'sk_test123',
      options: {
        maxNetworkRetries: 3,
      },
    },
  },
})
