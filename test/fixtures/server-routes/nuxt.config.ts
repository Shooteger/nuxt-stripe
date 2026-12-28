// Tenants, webhooks and hooks behind a real build. Used by test/server.test.ts
export default defineNuxtConfig({
  modules: ['../../../src/module'],
  compatibilityDate: '2026-05-22',
  stripe: {
    server: {
      secretKey: 'sk_test_fixture',
      // The port is set with NUXT_STRIPE_OPTIONS_PORT when the server starts
      options: { host: '127.0.0.1', port: 1, protocol: 'http', maxNetworkRetries: 0 },
      webhookSecrets: { platform: 'whsec_platform', connect: '' },
    },
    client: { publishableKey: 'pk_test_fixture', load: 'manual' },
  },
})
