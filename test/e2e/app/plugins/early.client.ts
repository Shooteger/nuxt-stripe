// Waits for Stripe.js before the page hydrates
export default defineNuxtPlugin(async () => {
  if (useRoute().path === '/early') await useClientStripe().loadStripe()
})
