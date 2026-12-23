<script setup lang="ts">
const { stripe } = useClientStripe()
</script>

<template>
  <section>
    <p data-testid="island">
      {{ stripe ? 'instance' : 'rendered on the server' }}
    </p>
    <StripeStatus
      nuxt-client
      name="in-island"
    />
  </section>
</template>
