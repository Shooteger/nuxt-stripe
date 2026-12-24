<script setup lang="ts">
const { status, error, retry } = useClientStripe()
</script>

<template>
  <p id="status">{{ status }} {{ error?.code }}</p>
  <button id="retry" @click="retry">retry</button>
</template>
