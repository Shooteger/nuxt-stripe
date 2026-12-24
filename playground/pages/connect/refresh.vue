<script setup lang="ts">
// Stripe sends the seller here when a link has expired. The new link belongs to the signed-in
// seller: this page takes nothing from its address.
const failed = ref(false)

onMounted(async () => {
  try {
    const { url } = await $fetch('/api/connect/onboarding', { method: 'POST' })
    await navigateTo(url, { external: true, replace: true })
  }
  catch {
    failed.value = true
  }
})
</script>

<template>
  <section>
    <h1>Seller account</h1>
    <p v-if="failed" role="alert">
      The onboarding could not be opened. <NuxtLink to="/connect">Back to your account</NuxtLink>
    </p>
    <p v-else>Opening the onboarding again.</p>
  </section>
</template>
