<script setup lang="ts">
const { data: account } = await useFetch('/api/connect/account')

const payment = shallowRef<{ orderId: string, clientSecret: string | null, stripeAccount: string }>()
const message = ref('')
const paying = ref(false)

const { container, status, error, confirm } = useStripeElements({
  clientSecret: () => payment.value?.clientSecret,
  stripeAccount: () => payment.value?.stripeAccount,
})

async function start() {
  try {
    payment.value = await $fetch('/api/payment', { method: 'POST' })
  }
  catch {
    message.value = 'The payment could not be started. Please try again.'
  }
}

async function pay() {
  const returnUrl = `/orders/${payment.value?.orderId}`
  message.value = ''
  paying.value = true
  const result = await confirm({ returnUrl })
  paying.value = false

  if (result.ok) await navigateTo(returnUrl)
  else message.value = result.error.message
}
</script>

<template>
  <section>
    <h1>Postcard, €12.00</h1>
    <p>Sold by the seller: the payment runs on the seller's account, and the form is part of this page.</p>

    <p v-if="account?.status !== 'verified'">
      The seller cannot take payments yet. <NuxtLink to="/connect">Finish the onboarding first.</NuxtLink>
    </p>
    <button v-else-if="!payment" @click="start">Buy</button>
    <form v-else @submit.prevent="pay">
      <div ref="container" class="element" />
      <p v-if="error" role="alert">{{ classifyStripeError(error).message }}</p>
      <button :disabled="status !== 'ready' || paying">Pay €12.00</button>
    </form>

    <p v-if="message" role="alert">{{ message }}</p>
  </section>
</template>
