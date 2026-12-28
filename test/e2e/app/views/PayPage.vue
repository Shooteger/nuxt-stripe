<script setup lang="ts">
const { path } = useRoute()
const payment = shallowRef<{ seller: string, clientSecret: string }>()
const theme = ref<'stripe' | 'night'>('stripe')
const result = ref('')

const { container, status, error, confirm, retry } = useStripeElements({
  clientSecret: () => payment.value?.clientSecret,
  stripeAccount: () => payment.value?.seller,
  appearance: () => ({ theme: theme.value }),
})

async function buyFrom(seller: string) {
  payment.value = await $fetch('/api/payment', { method: 'POST', body: { seller } })
}
// In the browser, so that it also works on cached and static pages
onMounted(() => buyFrom('acct_1'))

async function pay(redirect: 'if_required' | 'always') {
  const outcome = await confirm({
    returnUrl: path.replace('pay', 'paid'),
    redirect,
    beforeConfirm: () => $fetch('/api/reserve', { method: 'POST' }),
  })
  result.value = outcome.ok ? `${outcome.intent.id} ${outcome.intent.status}` : `${outcome.error.kind}: ${outcome.error.message}`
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
    <button @click="pay('if_required')">
      Pay
    </button>
    <button @click="pay('always')">
      Pay with 3-D Secure
    </button>
    <button @click="retry">
      Retry
    </button>
    <button
      v-for="seller in ['acct_1', 'acct_2']"
      :key="seller"
      @click="buyFrom(seller)"
    >
      Buy from {{ seller }}
    </button>
    <button @click="theme = theme === 'night' ? 'stripe' : 'night'">
      Switch theme
    </button>
    <p data-testid="result">
      {{ result }}
    </p>
  </main>
</template>
