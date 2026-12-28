# Subscriptions

Stripe charges the customer again each month or year. You need three things: a [Checkout](./checkout.md) page to subscribe, a webhook that saves the state, and the customer portal, where people change their card or cancel.

First create a product with a recurring price in the [Stripe Dashboard](https://dashboard.stripe.com/test/products), and copy the id of the price (`price_…`).

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  runtimeConfig: {
    siteUrl: 'http://localhost:3000', // NUXT_SITE_URL in production
    proPriceId: '', // NUXT_PRO_PRICE_ID
  },
})
```

## 1. Save the state with the user

```ts
// file: server/utils/users.ts
import type { H3Event } from 'h3'

export interface User {
  id: string
  email: string
  stripeCustomer?: string
  subscription?: { id: string, status: string }
}

// Replace this with your database
const users = new Map<string, User>()

/** Replace this with your session */
export async function requireUser(event: H3Event): Promise<User> {
  const user = users.get(event.context.userId)
  if (!user) throw createError({ statusCode: 401 })
  return user
}

export function findUserByCustomer(customer: string): User | undefined {
  return [...users.values()].find(user => user.stripeCustomer === customer)
}

export function hasAccess(status: string | undefined): boolean {
  return status === 'active' || status === 'trialing'
}
```

When a renewal fails, the status is `past_due` while Stripe tries again. Add it to `hasAccess` if your customers keep their access during this time.

## 2. Subscribe

```ts
// file: server/api/subscribe.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl, proPriceId } = useRuntimeConfig(event)
  const user = await requireUser(event)
  if (hasAccess(user.subscription?.status)) {
    throw createError({ statusCode: 409, statusMessage: 'Already subscribed' })
  }

  const stripe = useServerStripe(event)
  if (!user.stripeCustomer) {
    const customer = await stripe.customers.create(
      { email: user.email, metadata: { userId: user.id } },
      // A double click does not create two customers
      { idempotencyKey: `customer-${user.id}` },
    )
    user.stripeCustomer = customer.id // save it in your database
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: user.stripeCustomer,
    line_items: [{ price: proPriceId, quantity: 1 }],
    success_url: `${siteUrl}/account`,
    cancel_url: `${siteUrl}/account`,
  })
  return { url: session.url }
})
```

## 3. Keep the state up to date

These three events cover the start, renewals, failed payments and the end:

```ts
// file: server/api/webhooks/stripe.post.ts
import { defineStripeWebhook } from '#stripe/server'
import type { ServerStripe } from '#stripe/server'

async function onChange(
  event: { data: { object: ServerStripe.Subscription } },
  { stripe }: { stripe: ServerStripe },
) {
  // Events can arrive in the wrong order, so read the current state
  const { id, status, customer } = await stripe.subscriptions.retrieve(event.data.object.id)
  const user = findUserByCustomer(typeof customer === 'string' ? customer : customer.id)
  if (!user) return

  // The end of an old subscription does not end a newer one
  const isOther = user.subscription && user.subscription.id !== id
  if (isOther && !hasAccess(status)) return

  user.subscription = { id, status } // save it in your database
}

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'customer.subscription.created': onChange,
    'customer.subscription.updated': onChange,
    'customer.subscription.deleted': onChange,
  },
})
```

Check `hasAccess(user.subscription?.status)` in every server route that is only for subscribers. Hiding a page in the browser is not enough.

## 4. Change or cancel

The customer portal is a page of Stripe. Save its [settings](https://dashboard.stripe.com/test/settings/billing/portal) once in the Dashboard, for test and live mode.

```ts
// file: server/api/portal.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  const { stripeCustomer } = await requireUser(event)
  if (!stripeCustomer) throw createError({ statusCode: 409, statusMessage: 'No subscription yet' })

  const session = await useServerStripe(event).billingPortal.sessions.create({
    customer: stripeCustomer,
    return_url: `${siteUrl}/account`,
  })
  return { url: session.url }
})
```

Take the customer from the signed-in user, never from the request: whoever has the link can manage the subscription.

```vue
<!-- file: app/pages/account.vue -->
<script setup lang="ts">
async function open(path: '/api/subscribe' | '/api/portal') {
  const { url } = await $fetch<{ url: string | null }>(path, { method: 'POST' })
  if (url) await navigateTo(url, { external: true })
}
</script>

<template>
  <button @click="open('/api/subscribe')">Subscribe</button>
  <button @click="open('/api/portal')">Manage subscription</button>
</template>
```

## Test it

[Webhooks](./webhooks.md#on-your-machine) shows how the events reach your machine. To test a renewal without waiting for a month, use a [test clock](https://docs.stripe.com/billing/testing/test-clocks) of Stripe.
