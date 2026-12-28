<script setup lang="ts">
defineProps<{ name: string }>()

const { stripe, isLoading } = useClientStripe()
const label = 'instance'
</script>

<template>
  <p :data-testid="name">
    {{ stripe ? `${label} ${stub(stripe)?.id} ${stub(stripe)?.key}` : isLoading ? 'loading' : 'empty' }}
  </p>
</template>
