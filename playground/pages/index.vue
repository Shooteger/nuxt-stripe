<script setup lang="ts">
const failed = ref(false)

async function buy() {
  failed.value = false
  try {
    const { url } = await $fetch('/api/checkout', { method: 'POST' })
    if (url) await navigateTo(url, { external: true })
  }
  catch {
    failed.value = true
  }
}
</script>

<template>
  <section>
    <h1>Poster, €25.00</h1>
    <p>
      Sold by the platform with Stripe Checkout. Nothing here talks to Stripe: a local server and a small script
      take its place, and all keys are made up.
    </p>
    <button @click="buy">Buy</button>
    <p v-if="failed" role="alert">The checkout could not be started. Please try again.</p>
  </section>
</template>
