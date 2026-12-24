import { defineNuxtPlugin } from 'nuxt/app'
import { useClientStripe } from '../composables/useClientStripe'

// Only registered with `stripe.client.load: 'global'`
export default defineNuxtPlugin(() => {
  void useClientStripe().loadStripe()
})
