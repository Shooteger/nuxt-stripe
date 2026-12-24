// App for scripts/matrix.mjs. Runs on Nuxt 3, 4 and 5, so it only uses what all of them have.
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  compatibilityDate: '2026-05-22',
  routeRules: {
    '/client-only': { ssr: false },
    '/static': { prerender: true },
  },
  stripe: {
    server: {
      secretKey: 'sk_test_build',
      // The port is set with NUXT_STRIPE_OPTIONS_PORT when the server starts
      options: { host: '127.0.0.1', port: 1, protocol: 'http', maxNetworkRetries: 0 },
    },
    client: { publishableKey: 'pk_test_build', load: 'manual' },
  },
})
