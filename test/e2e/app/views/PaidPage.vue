<script setup lang="ts">
const route = useRoute()
const { path } = route
const order = ref<{ seller: string, fulfilled: number }>()
const paymentStatus = ref('')

const { loadStripe } = useClientStripe({ stripeAccount: () => order.value?.seller })

// Not in setup or onMounted: a prerendered page has no query before it is hydrated
onNuxtReady(async () => {
  const { payment_intent: payment, payment_intent_client_secret: secret } = route.query
  order.value = await $fetch('/api/order', { query: { payment } })
  const stripe = await loadStripe()
  const { paymentIntent } = await stripe!.retrievePaymentIntent(String(secret))
  paymentStatus.value = paymentIntent!.status
})
</script>

<template>
  <main>
    <h1>{{ path }}</h1>
    <p data-testid="payment">
      {{ paymentStatus }}
    </p>
    <p data-testid="order">
      fulfilled {{ order?.fulfilled }}
    </p>
  </main>
</template>
