<script setup lang="ts">
const { data: account, refresh } = await useFetch('/api/connect/account')
const failed = ref(false)

async function openOnboarding() {
  failed.value = false
  try {
    const { url } = await $fetch('/api/connect/onboarding', { method: 'POST' })
    await navigateTo(url, { external: true })
  }
  catch {
    failed.value = true
  }
}
</script>

<template>
  <section>
    <h1>Seller account</h1>
    <p>You are signed in as the seller. Status: <strong>{{ account?.status ?? 'no account yet' }}</strong></p>

    <template v-if="account?.requirements.length">
      <p>Stripe still needs:</p>
      <ul>
        <li v-for="requirement in account.requirements" :key="requirement">{{ requirement }}</li>
      </ul>
    </template>

    <button v-if="!account?.status || account.status === 'restricted'" @click="openOnboarding">
      {{ account?.stripeAccount ? 'Continue the onboarding' : 'Start the onboarding' }}
    </button>
    <button @click="refresh()">Reload</button>
    <p v-if="failed" role="alert">The onboarding could not be opened. Please try again.</p>
  </section>
</template>
