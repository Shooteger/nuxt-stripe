// One app, built once per render mode by test/e2e/setup.ts, which sets the E2E_* variables
const mode = process.env.E2E_MODE

const views = {
  StripePage: ['/', '/about', '/prerendered', '/swr', '/isr', '/cached', '/client-only', '/early'],
  PlainPage: ['/plain'],
  IslandsPage: ['/islands'],
  LazyPage: ['/lazy'],
  SetupPage: ['/setup'],
  MountedPage: ['/mounted'],
  AccountsPage: ['/accounts'],
  CheckoutPage: ['/checkout', '/checkout-prerendered', '/checkout-client-only', '/checkout-kept'],
}

export default defineNuxtConfig({
  modules: [process.env.E2E_MODULE ?? '../../../dist/module.mjs'],

  ssr: mode !== 'spa',

  pages: true,

  runtimeConfig: {
    public: { mode },
  },

  buildDir: process.env.E2E_DIR && `${process.env.E2E_DIR}/nuxt`,

  routeRules: mode === 'hybrid'
    ? {
        '/prerendered': { prerender: true },
        '/swr': { swr: 60 },
        '/isr': { isr: 60 },
        '/cached': { cache: { maxAge: 60 } },
        '/client-only': { ssr: false },
        '/checkout-prerendered': { prerender: true },
        '/checkout-client-only': { ssr: false },
        '/old': { redirect: '/about' },
      }
    : {},

  experimental: {
    componentIslands: { selectiveClient: true },
  },

  compatibilityDate: '2026-12-01',

  nitro: {
    output: { dir: process.env.E2E_DIR && `${process.env.E2E_DIR}/output` },
  },

  vite: {
    define: {
      // Without it, a production build stays silent about attributes that do not match
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true',
    },
  },

  telemetry: false,

  hooks: {
    'pages:extend'(pages) {
      for (const [view, paths] of Object.entries(views)) {
        for (const path of paths) pages.push({ name: path, path, file: `~/views/${view}.vue`, meta: { keepalive: path === '/checkout-kept' } })
      }
    },
  },

  stripe: {
    server: {
      secretKey: 'sk_test_fakeBuild',
      // Port 1 answers nobody: without NUXT_STRIPE_OPTIONS_PORT a request fails, it never leaves the machine
      options: { host: '127.0.0.1', port: 1, protocol: 'http', maxNetworkRetries: 0 },
    },
    client: {
      publishableKey: process.env.E2E_PUBLISHABLE_KEY ?? 'pk_test_fakeBuild',
      ...process.env.E2E_GLOBAL && { load: 'global' as const, advancedFraudSignals: false },
    },
  },
})
