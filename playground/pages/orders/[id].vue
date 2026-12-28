<script setup lang="ts">
const id = useRoute('orders-id').params.id
const { data: order, refresh } = await useFetch(`/api/orders/${id}`)

// The webhook marks the order as paid, it can arrive after the buyer
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(async () => {
    if (order.value?.status !== 'open') return clearInterval(timer)
    await refresh()
  }, 1000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <section>
    <h1>Your order</h1>
    <p v-if="!order">There is no such order.</p>
    <p v-else-if="order.status === 'paid'">Thank you! Your {{ order.product }} is paid.</p>
    <p v-else>We are waiting for the confirmation of your payment.</p>
  </section>
</template>
