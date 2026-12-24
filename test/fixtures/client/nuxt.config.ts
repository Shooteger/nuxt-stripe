export default defineNuxtConfig({
  modules: ['../../../src/module'],
  routeRules: {
    '/spa-form': { ssr: false },
    '/static-form': { prerender: true },
  },
  stripe: {
    client: { publishableKey: 'pk_test123' },
  },
})
