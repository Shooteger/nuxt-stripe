<script setup lang="ts">
const { path } = useRoute()
const { loadStripe } = useClientStripe()
const { data } = await useFetch('/api/balance')
// Drawn once where the page is rendered, so a cached page keeps its number
const renderId = useState(`render-${path}`, () => Math.random().toString(36).slice(2))
</script>

<template>
  <main>
    <h1>{{ path }}</h1>
    <StripeStatus name="first" />
    <StripeStatus name="second" />
    <p data-testid="balance">
      {{ data?.object }}
    </p>
    <p data-testid="render-id">
      {{ renderId }}
    </p>
    <button @click="loadStripe">
      Retry
    </button>
  </main>
</template>
