<script setup lang="ts">
const { path } = useRoute()
const account = ref('acct_1')
// A new payment for each account, as an app would create it
const clientSecret = computed(() => `pi_${account.value.slice(5)}_secret_x`)
const steps = ref<string[]>([])
const result = ref('')

const { container, status, error, confirm, retry } = useStripeElements({ clientSecret, stripeAccount: account })

async function pay() {
  const outcome = await confirm({
    returnUrl: '/plain',
    beforeConfirm: () => {
      const calls = (window as unknown as { __stripeCalls: { method: string }[] }).__stripeCalls
      steps.value.push(`beforeConfirm after ${calls.at(-1)!.method}`)
    },
  })
  result.value = outcome.ok ? outcome.intent.status : `${outcome.error.kind}: ${outcome.error.message}`
}
</script>

<template>
  <main>
    <h1>{{ path }}</h1>
    <p data-testid="status">
      {{ status }} {{ error?.code }}
    </p>
    <div
      ref="container"
      data-testid="container"
    />
    <button @click="pay">
      Pay
    </button>
    <button @click="retry">
      Retry
    </button>
    <button @click="account = 'acct_2'">
      Switch account
    </button>
    <p data-testid="steps">
      {{ steps.join() }}
    </p>
    <p data-testid="result">
      {{ result }}
    </p>
  </main>
</template>
