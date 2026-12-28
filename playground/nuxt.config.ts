export default defineNuxtConfig({
  modules: ['../src/module'],
  devtools: { enabled: true },
  runtimeConfig: {
    // Where Stripe sends people back to. Set NUXT_SITE_URL when the dev server uses another address
    siteUrl: 'http://localhost:3000',
  },
  // All keys here are made up. In your app they come from NUXT_STRIPE_* and NUXT_PUBLIC_STRIPE_* only
  stripe: {
    client: {
      publishableKey: 'pk_test_playground',
    },
    server: {
      secretKey: 'sk_test_playground',
      webhookSecrets: {
        platform: 'whsec_playground_platform',
        connect: 'whsec_playground_connect',
      },
      // The local server of modules/fake-stripe, so no request leaves this machine
      options: { host: '127.0.0.1', port: 12111, protocol: 'http', maxNetworkRetries: 0 },
    },
  },
  compatibilityDate: '2026-05-22',
})
