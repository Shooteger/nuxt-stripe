<script setup lang="ts">
const { loadStripe } = useClientStripe()
const load = (stripeAccount: string) => loadStripe(undefined, { stripeAccount })
const accounts = shallowRef<Awaited<ReturnType<typeof load>>[]>([])

onMounted(async () => {
  // Together with the automatic load of the shared instance
  accounts.value = await Promise.all(['acct_1', 'acct_2', 'acct_1'].map(load))
})
</script>

<template>
  <main>
    <h1>/accounts</h1>
    <StripeStatus name="first" />
    <p
      v-for="(account, index) in accounts"
      :key="index"
      data-testid="account"
    >
      {{ stub(account)?.options?.stripeAccount }} {{ stub(account)?.id }}
    </p>
  </main>
</template>
