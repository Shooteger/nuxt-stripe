// App for scripts/matrix.mjs. Runs on Nuxt 3, 4 and 5, so it only uses what all of them have.
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  compatibilityDate: '2026-05-22',
  runtimeConfig: {
    // Placeholders of an app that comes from v1 or @unlok-co/nuxt-stripe. They are moved to the new
    // names, so the types that Nuxt generates from the final config do not know them
    // @ts-expect-error the old name still works, but is not typed
    stripe: { key: '' },
    // @ts-expect-error the old name still works, but is not typed
    public: { stripe: { key: '' } },
  },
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
    client: { publishableKey: 'pk_test_build', manualClientLoad: true },
  },
})
