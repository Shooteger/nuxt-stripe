<script setup lang="ts">
const { stripe, loadStripe } = useClientStripe()
const result = ref('waiting')

onMounted(async () => {
  const instance = await loadStripe()
  result.value = stripe.value && stripe.value === instance ? 'same instance' : 'no instance'
})
</script>

<template>
  <main>
    <h1>/mounted</h1>
    <StripeStatus name="first" />
    <p data-testid="mounted">
      {{ result }}
    </p>
  </main>
</template>
