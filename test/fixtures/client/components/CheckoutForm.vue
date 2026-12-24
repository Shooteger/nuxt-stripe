<script setup lang="ts">
const account = ref('acct_1')
// A new payment for each account, as an app would create it
const clientSecret = computed(() => `pi_${account.value.slice(5)}_secret_x`)
const steps = ref<string[]>([])
const result = ref('')

const { container, status, error, confirm, retry } = useStripeElements({ clientSecret, stripeAccount: account })

async function pay() {
  const outcome = await confirm({
    returnUrl: '/empty-page',
    beforeConfirm: () => {
      const calls = (window as unknown as { __stripeCalls: { method: string }[] }).__stripeCalls
      steps.value.push(`beforeConfirm after ${calls.at(-1)!.method}`)
    },
  })
  result.value = outcome.ok ? outcome.intent.status : `${outcome.error.kind}: ${outcome.error.message}`
}
</script>

<template>
  <form @submit.prevent>
    <p id="status">{{ status }} {{ error?.code }}</p>
    <div id="container" ref="container" />
    <button id="pay" type="button" @click="pay">pay</button>
    <button id="retry" type="button" @click="retry">retry</button>
    <button id="switch" type="button" @click="account = 'acct_2'">switch account</button>
    <p id="steps">{{ steps.join() }}</p>
    <p id="result">{{ result }}</p>
  </form>
</template>
