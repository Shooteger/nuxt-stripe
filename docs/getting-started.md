# Your first payment

[Install the module](../README.md#install) and set your two test keys first.

## 1. Create the payment on the server

```ts
// file: server/api/checkout.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const session = await useServerStripe(event).checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: { currency: 'eur', unit_amount: 2500, product_data: { name: 'Poster' } },
    }],
    success_url: 'http://localhost:3000/?paid=yes',
    cancel_url: 'http://localhost:3000/',
  })
  return { url: session.url }
})
```

## 2. Send the buyer to Stripe

```vue
<!-- file: app/app.vue -->
<script setup lang="ts">
const route = useRoute()

async function buy() {
  const { url } = await $fetch('/api/checkout', { method: 'POST' })
  if (url) await navigateTo(url, { external: true })
}
</script>

<template>
  <p v-if="route.query.paid">Thank you!</p>
  <button v-else @click="buy">Buy the poster for €25</button>
</template>
```

Start the app with `npm run dev`, click the button and pay with the test card `4242 4242 4242 4242`, any future date and any CVC.

## 3. Find out that it was paid

Anybody can open the "Thank you" address. Only a webhook tells you that the money is there:

```ts
// file: server/api/webhooks/stripe.post.ts
import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  on: {
    'checkout.session.completed': (event) => {
      const session = event.data.object
      if (session.payment_status === 'paid') console.log('Paid:', session.id, session.amount_total)
    },
  },
})
```

For a local test, let the [Stripe CLI](https://docs.stripe.com/stripe-cli) forward the events. It prints a secret that starts with `whsec_`. Put it in your `.env` as `NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM` and restart the app.

```bash
stripe listen --events checkout.session.completed --forward-to localhost:3000/api/webhooks/stripe
```

## Three rules

- **Prices come from the server.** Never take an amount from the browser.
- **Fulfil orders in the webhook**, not on the page the buyer comes back to.
- **Keep the secret key on the server.** The build fails when it is anywhere in the public config, and the server refuses to run when `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is not a publishable key.

## Next

- Keep track of orders: [Checkout](./checkout.md)
- Handle events safely: [Webhooks](./webhooks.md)

On Nuxt 5, import `defineEventHandler` from `nuxt/server`, it is no auto-import there.
