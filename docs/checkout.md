# Checkout

Stripe Checkout is a payment page that Stripe hosts. It supports cards, wallets, local payment methods, discount codes and 3D Secure. Start with it, and use your own form ([Payment Element](./payment-element.md)) only when you need one.

This page builds a small shop step by step. The parts belong together:

1. The server saves an order and creates a Checkout Session.
2. The buyer pays on the page of Stripe.
3. A webhook marks the order as paid.
4. The buyer comes back and sees the order.

## 1. Save the order

Keep your orders in a database. The example uses a `Map`, so it runs as it is.

```ts
// file: server/utils/orders.ts
import { randomUUID } from 'node:crypto'

const products = { poster: { name: 'Poster', amount: 2500, currency: 'eur' } }

export interface Order {
  id: string
  name: string
  /** In the smallest unit, so 2500 is €25.00 */
  amount: number
  currency: string
  status: 'open' | 'paid'
}

// Replace this with your database
const orders = new Map<string, Order>()

export function isProduct(value: unknown): value is keyof typeof products {
  return typeof value === 'string' && Object.hasOwn(products, value)
}

export function createOrder(product: keyof typeof products): Order {
  const order: Order = { id: randomUUID(), ...products[product], status: 'open' }
  orders.set(order.id, order)
  return order
}

export function getOrder(id: string | undefined): Order | undefined {
  return id ? orders.get(id) : undefined
}
```

## 2. Create the session

Stripe needs full addresses to come back to. Keep the address of your site in the config, and do not read it from the request: a visitor can change the `Host` header.

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  runtimeConfig: {
    siteUrl: 'http://localhost:3000', // NUXT_SITE_URL in production
  },
})
```

```ts
// file: server/api/checkout.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  // The browser only says what to buy. The price comes from the server
  const body = await readBody<{ product?: string }>(event)
  const product = body?.product
  if (!isProduct(product)) throw createError({ statusCode: 400, statusMessage: 'Unknown product' })
  const order = createOrder(product)

  const session = await useServerStripe(event).checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: { currency: order.currency, unit_amount: order.amount, product_data: { name: order.name } },
    }],
    metadata: { orderId: order.id },
    success_url: `${siteUrl}/orders/${order.id}`,
    cancel_url: siteUrl,
  })
  return { url: session.url }
})
```

Use `POST` for every route that creates something. A `GET` can run by accident, for example when a browser or a bot loads a link in advance.

## 3. Mark the order as paid

Some payment methods, such as bank debits, confirm days later. Then `checkout.session.completed` arrives with the `payment_status` `unpaid`, and `checkout.session.async_payment_succeeded` follows. Handle both the same way.

```ts
// file: server/api/webhooks/stripe.post.ts
import { defineStripeWebhook } from '#stripe/server'
import type { ServerStripe } from '#stripe/server'

function onCheckout(event: { data: { object: ServerStripe.Checkout.Session } }) {
  const session = event.data.object
  if (session.payment_status !== 'paid') return

  const order = getOrder(session.metadata?.orderId)
  if (order && order.amount === session.amount_total && order.currency === session.currency) {
    order.status = 'paid'
  }
}

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'checkout.session.completed': onCheckout,
    'checkout.session.async_payment_succeeded': onCheckout,
  },
})
```

Discounts, taxes and shipping change `amount_total`. If you use them, compare `amount_subtotal` instead.

[Webhooks](./webhooks.md) explains the secret, local tests, and how to handle each event only once.

## 4. Show the order

The buyer can be back before the webhook has arrived, so the page asks again until the order is paid.

Pages need `<NuxtPage />` in `app/app.vue`. A new Nuxt app has a welcome page there: replace it, or delete the file.

```ts
// file: server/api/orders/[id].get.ts
export default defineEventHandler((event) => {
  const order = getOrder(getRouterParam(event, 'id'))
  if (!order) throw createError({ statusCode: 404, statusMessage: 'Order not found' })
  return { name: order.name, status: order.status }
})
```

```vue
<!-- file: app/pages/orders/[id].vue -->
<script setup lang="ts">
const route = useRoute()
const { data: order, refresh } = await useFetch(`/api/orders/${route.params.id}`)

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (order.value?.status === 'open') refresh()
    else clearInterval(timer)
  }, 2000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <p v-if="order?.status === 'paid'">Thank you! Your {{ order.name }} is paid.</p>
  <p v-else-if="order">We are waiting for the confirmation of your payment.</p>
  <p v-else>There is no such order.</p>
</template>
```

```vue
<!-- file: app/pages/index.vue -->
<script setup lang="ts">
async function buy() {
  const { url } = await $fetch('/api/checkout', { method: 'POST', body: { product: 'poster' } })
  if (url) await navigateTo(url, { external: true })
}
</script>

<template>
  <button @click="buy">Buy the poster for €25</button>
</template>
```

## Checkout inside of your page

The same payment page can be part of your site. Create the session with `ui_mode: 'embedded_page'` and one `return_url` instead of the two addresses, and return the `client_secret`:

```ts
// file: server/api/embedded-checkout.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  const order = createOrder('poster')

  const session = await useServerStripe(event).checkout.sessions.create({
    ui_mode: 'embedded_page',
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: { currency: order.currency, unit_amount: order.amount, product_data: { name: order.name } },
    }],
    metadata: { orderId: order.id },
    return_url: `${siteUrl}/orders/${order.id}`,
  })
  return { clientSecret: session.client_secret }
})
```

```vue
<!-- file: app/pages/embedded.vue -->
<script setup lang="ts">
const { loadStripe, error } = useClientStripe()
const container = useTemplateRef('container')
let checkout: { mount(target: HTMLElement): void, destroy(): void } | undefined

onMounted(async () => {
  const stripe = await loadStripe()
  if (!stripe) return
  const { clientSecret } = await $fetch('/api/embedded-checkout', { method: 'POST' })
  if (!clientSecret) return
  checkout = await stripe.createEmbeddedCheckoutPage({ clientSecret })
  // The buyer may have left the page by now
  if (container.value) checkout.mount(container.value)
  else checkout.destroy()
})
onBeforeUnmount(() => checkout?.destroy())
</script>

<template>
  <div ref="container" />
  <p v-if="error" role="alert">{{ classifyStripeError(error).message }}</p>
</template>
```

`stripe` 20 calls this mode `embedded` instead of `embedded_page`.

## Sell a subscription

See [Subscriptions](./subscriptions.md).

## Sell for somebody else

On a platform, the session can belong to the account of a seller. See [Connect](./connect.md).
