export default defineNuxtPlugin(async (nuxtApp) => {
  const { path } = useRoute()
  // Waits for Stripe.js before the page hydrates
  if (path === '/early') await useClientStripe().loadStripe()
  // Nuxt waits for this before it ends the hydration, the components are mounted already
  if (path === '/mounted') nuxtApp.hook('page:finish', () => new Promise<void>(done => setTimeout(done, 1000)))
})
