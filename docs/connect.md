# Connect

With [Stripe Connect](https://docs.stripe.com/connect) you take payments for other businesses. Your own Stripe account is the platform, each business has a connected account (`acct_…`).

- [Which account does the payment belong to?](#which-account-does-the-payment-belong-to)
- [Requests on a connected account](#requests-on-a-connected-account)
- [Onboarding](#onboarding)
- [Can the account take payments?](#can-the-account-take-payments)
- [Embedded components](#embedded-components)
- [Webhooks](#webhooks)

## Which account does the payment belong to?

| | Direct charge | Destination charge |
| --- | --- | --- |
| The payment belongs to | The connected account | Your platform |
| On the server | `useServerStripe(event, { stripeAccount })` | `useServerStripe(event)` with `transfer_data.destination` |
| In the browser | `stripeAccount` is needed | No `stripeAccount` |
| The webhook arrives with the secret | `connect` | `platform` |

## Requests on a connected account

```ts
// file: server/api/seller-payment.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { stripeAccount } = await requireSeller(event)

  const intent = await useServerStripe(event, { stripeAccount }).paymentIntents.create({
    amount: 2500,
    currency: 'eur',
    application_fee_amount: 250, // your share
    automatic_payment_methods: { enabled: true },
  })
  return { clientSecret: intent.client_secret, stripeAccount }
})
```

`requireSeller` is your own code: it reads who is signed in and loads the business.

```ts
// file: server/utils/seller.ts
import type { H3Event } from 'h3'

/** Replace this with your session and your database */
export async function requireSeller(event: H3Event): Promise<{ stripeAccount: string }> {
  const seller = event.context.seller as { stripeAccount?: string } | undefined
  if (!seller) throw createError({ statusCode: 401 })
  if (!seller.stripeAccount) throw createError({ statusCode: 409, statusMessage: 'No Stripe account yet' })
  return { stripeAccount: seller.stripeAccount }
}
```

Every request of this client runs on the given account:

- When `stripeAccount` is empty or `undefined`, `useServerStripe` throws `NUXT_STRIPE_E004`. A forgotten `await` or a missing row never ends in a payment on your own account.
- When a single request asks for another account, it is not sent and fails with `NUXT_STRIPE_E005`.

**Never pass `stripeAccount` to a single request**, like in `stripe.customers.retrieve(id, { stripeAccount })`:

- With the value `undefined`, that request runs on your platform. The Stripe SDK gives no way to notice it.
- From `stripe` 22 on, this call reads the object as parameters instead of options. The module blocks it.
- `stripe` 20 and 21 drop `stripeAccount` without an error when it is in the parameters of `rawRequest()`, and the request runs on your platform.

Pick the parameters of a Stripe call by name. Never pass the query or the body of a request as a whole.

Outside of a request, for example in a task or a queue, use `createServerStripe({ stripeAccount })`. Call it inside of a function: at the top level of a file, the server is not ready yet.

A client that you create with `new Stripe()` has none of these checks. You only need one when each business gives you [its own Stripe key](./recipes/tenant-keys.md). Organization keys (`sk_org_…`) together with `stripeAccount` are not supported.

## Onboarding

Stripe collects the details of a business on its own pages. You create an account once, save its id, and send the person there with a link.

```ts
// file: server/api/connect/onboarding.post.ts
import { createStripeOnboardingLink } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  const { stripeAccount } = await requireSeller(event)

  setResponseHeader(event, 'cache-control', 'no-store')
  const { url } = await createStripeOnboardingLink(event, {
    account: stripeAccount,
    returnUrl: `${siteUrl}/connect`,
    refreshUrl: `${siteUrl}/connect/refresh`,
  })
  return { url }
})
```

A link works once and only for a few minutes. When it has expired, Stripe sends the person to `refreshUrl`. This page asks for a new link:

```vue
<!-- file: app/pages/connect/refresh.vue -->
<script setup lang="ts">
const failed = ref(false)

onMounted(async () => {
  try {
    const { url } = await $fetch('/api/connect/onboarding', { method: 'POST' })
    await navigateTo(url, { external: true, replace: true })
  }
  catch {
    failed.value = true
  }
})
</script>

<template>
  <p v-if="failed" role="alert">The page could not be opened. Please sign in and try again.</p>
  <p v-else>One moment, please.</p>
</template>
```

**Whoever has the link can enter identity and bank details for the account.** `createStripeOnboardingLink` does not check who asks, so follow these rules:

- Take `account` from the record of the person who is signed in. Never from the body, the query, or the address of the refresh page.
- Build both addresses from a fixed address. Never from a query parameter or the `Host` header.
- Do not send the link by e-mail and do not log it.

Coming back to `returnUrl` does not mean that the onboarding is finished. Read the state of the account.

`createStripeOnboardingLink` uses version 1 of the Account Links API. For version 2, call `stripe.v2.core.accountLinks.create()` yourself.

## Can the account take payments?

`getStripeAccountState` turns an account into one word. It understands accounts of the v1 and the v2 API.

| `status` | Meaning | What to do |
| --- | --- | --- |
| `verified` | The account can take payments and gets its money | Let it sell. `requirements` can still list something with a `deadline` |
| `pending` | Stripe is checking the details | Wait |
| `restricted` | Something is missing. Also a new account before the onboarding | Send the person to the onboarding |
| `rejected` | Stripe has closed or refused the account | It cannot be used any more |

While you develop, the [DevTools panel](./devtools.md#connect) shows the state of the accounts your app uses.

Save the state in your database and update it with the webhook:

```ts
// file: server/api/webhooks/connect.post.ts
import { defineStripeWebhook, getStripeAccountState } from '#stripe/server'

export default defineStripeWebhook({
  secrets: ['connect'],
  on: {
    'account.updated': (event, { account }) => {
      const { status, requirements, deadline } = getStripeAccountState(event.data.object)
      console.log('Save this for', account, status, requirements, deadline)
    },
  },
})
```

A v2 account has to be read with `include`, otherwise the function throws `NUXT_STRIPE_E022`:

```ts
const account = await stripe.v2.core.accounts.retrieve(id, {
  include: ['requirements', 'configuration.merchant', 'configuration.recipient'],
})
```

## Embedded components

Stripe has [components](https://docs.stripe.com/connect/supported-embedded-components) that show payments, payouts and settings of an account inside of your page. They need a client secret from your server:

```ts
// file: server/api/connect/session.post.ts
import { defineStripeAccountSession } from '#stripe/server'

export default defineStripeAccountSession({
  authorize: async (event) => {
    const { stripeAccount } = await requireSeller(event)
    return stripeAccount
  },
  components: {
    payments: { enabled: true },
    payouts: { enabled: true },
  },
})
```

`authorize` is required. It returns the account of the person who is signed in, or throws an error made by `createError`. The route answers with `{ clientSecret }` and only accepts `POST`.

When only some people may refund, use a function for `components`:

```ts
// file: server/api/connect/team-session.post.ts
import { defineStripeAccountSession } from '#stripe/server'

export default defineStripeAccountSession({
  authorize: async event => (await requireSeller(event)).stripeAccount,
  components: event => ({
    payments: { enabled: true, features: { refund_management: event.context.role === 'admin' } },
  }),
})
```

In the browser, install `@stripe/connect-js` and give it the secret:

```ts
import { loadConnectAndInitialize } from '@stripe/connect-js/pure'

const connect = loadConnectAndInitialize({
  publishableKey: useRuntimeConfig().public.stripe.publishableKey,
  fetchClientSecret: async () => (await $fetch('/api/connect/session', { method: 'POST' })).clientSecret,
})
container.value?.append(connect.create('payments'))
```

Run this in `onMounted`. Every client secret works once, so do not cache it. With a Content Security Policy, add `https://connect-js.stripe.com` to `script-src` and `frame-src`. With `nuxt-security`, also change the [Cross-Origin-Opener-Policy](./security.md#content-security-policy).

## Webhooks

Connected accounts have their own endpoint in the Stripe Dashboard, and so their own secret. A route can accept both: `secrets: ['platform', 'connect']`. In the handler, `stripe` is a client for the account of the event. Read [Check before you fulfil](./webhooks.md#check-before-you-fulfil).
