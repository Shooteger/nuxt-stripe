<script setup lang="ts">
// Runs on the server and again while the page hydrates, without waiting for it
void useClientStripe().loadStripe()
</script>

<template>
  <main>
    <h1>/setup</h1>
    <StripeStatus name="first" />
  </main>
</template>
