import { fileURLToPath } from 'node:url'

// One app, built once per render mode by test/e2e/setup.ts, which sets the E2E_* variables
const mode = process.env.E2E_MODE
const dist = process.env.E2E_DIST ?? fileURLToPath(new URL('../../../dist', import.meta.url))

const views = {
  StripePage: ['/', '/about', '/prerendered', '/swr', '/isr', '/cached', '/client-only', '/early'],
  PlainPage: ['/plain'],
  IslandsPage: ['/islands'],
  LazyPage: ['/lazy'],
  SetupPage: ['/setup'],
  MountedPage: ['/mounted'],
  AccountsPage: ['/accounts'],
  CheckoutPage: ['/checkout', '/checkout-prerendered', '/checkout-client-only', '/checkout-kept'],
  // The return page of /pay-x is /paid-x
  PayPage: ['/pay', '/pay-prerendered', '/pay-swr', '/pay-isr', '/pay-client-only', '/pay-moved', '/pay-kept'],
  PaidPage: ['/paid', '/paid-prerendered', '/paid-swr', '/paid-isr', '/paid-client-only'],
}

// Without 'strict-dynamic', so a script needs the nonce or an allowed host. The browser reads
// script-src-elem for scripts, and script-src only when that is missing
const scripts = ['\'self\'', '\'nonce-{{nonce}}\'']
const security = {
  headers: {
    // As docs/security.md says for pages with payments
    crossOriginEmbedderPolicy: 'unsafe-none',
    contentSecurityPolicy: {
      'default-src': ['\'self\''],
      'script-src': scripts,
      'script-src-elem': scripts,
      'frame-src': ['\'none\''],
    },
  },
}

export default defineNuxtConfig({
  modules: [`${dist}/module.mjs`, ...process.env.E2E_SECURITY ? ['nuxt-security'] : []],

  ssr: mode !== 'spa',

  pages: true,

  runtimeConfig: {
    public: { mode },
  },

  alias: { '#test-utils': `${dist}/test-utils/index.mjs` },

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
        '/pay-prerendered': { prerender: true },
        '/paid-prerendered': { prerender: true },
        '/pay-swr': { swr: 60 },
        '/paid-swr': { swr: 60 },
        '/pay-isr': { isr: 60 },
        '/paid-isr': { isr: 60 },
        '/pay-client-only': { ssr: false },
        '/paid-client-only': { ssr: false },
        '/paid-moved': { redirect: '/paid' },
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
        for (const path of paths) pages.push({ name: path, path, file: `~/views/${view}.vue`, meta: { keepalive: path.endsWith('-kept') } })
      }
    },
  },

  ...process.env.E2E_SECURITY && { security },

  stripe: {
    ...process.env.E2E_SECURITY && { security: 'auto' as const },
    server: {
      secretKey: 'sk_test_fakeBuild',
      webhookSecrets: { connect: 'whsec_fakeConnect' },
      // Port 1 answers nobody: without NUXT_STRIPE_OPTIONS_PORT a request fails, it never leaves the machine
      options: { host: '127.0.0.1', port: 1, protocol: 'http', maxNetworkRetries: 0 },
    },
    client: {
      publishableKey: process.env.E2E_PUBLISHABLE_KEY ?? 'pk_test_fakeBuild',
      ...process.env.E2E_GLOBAL && { load: 'global' as const, advancedFraudSignals: false },
    },
  },
})
