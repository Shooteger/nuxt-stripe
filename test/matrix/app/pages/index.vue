<script setup lang="ts">
const { stripe, isLoading } = useClientStripe()
</script>

<template>
  <p>matrix: {{ isLoading }} {{ stripe === null }}</p>
</template>
