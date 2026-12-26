# @shooteger/nuxt-stripe

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

Take payments with [Stripe](https://stripe.com) in a Nuxt app: a typed Stripe client on the server, Stripe.js in the browser, webhooks, and Stripe Connect.

## Your first payment

You need a Nuxt app and the two test keys of your [Stripe account](https://dashboard.stripe.com/test/apikeys).

**1. Install**

```bash
npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js
```

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
})
```

```env
# .env
NUXT_STRIPE_SECRET_KEY=sk_test_...
NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

**2. Create the payment on the server**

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

**3. Send the buyer to Stripe**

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

**4. Find out that it was paid**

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

## What do you want to do?

| Task | Read |
| --- | --- |
| Sell with a payment page of Stripe, and keep track of orders | [Checkout](./docs/checkout.md) |
| Put the payment form into your own page | [Payment Element](./docs/payment-element.md) |
| Handle events of Stripe once and safely | [Webhooks](./docs/webhooks.md) |
| Take payments for other businesses (platforms, marketplaces) | [Connect](./docs/connect.md) |
| Load Stripe.js when and how you want | [Stripe.js in the browser](./docs/client.md) |
| Test without a Stripe account | [Testing](./docs/testing.md) |
| Use it with a Content Security Policy, `nuxt-security` or `nuxt-csurf` | [Security](./docs/security.md) |
| See webhooks and requests while you develop | [DevTools](./docs/devtools.md) |
| Send errors to your monitoring | [Hooks](./docs/hooks.md) |
| Look up a message like `NUXT_STRIPE_E001` | [Errors](./docs/errors.md) |
| Change an option | [Configuration](./docs/configuration.md) |

The [playground](./playground) is a small shop with a seller, and it needs no Stripe account. Clone the repository and run `pnpm install && pnpm dev`. Only the tab Stripe CLI of the DevTools starts the real program, which refuses the made-up key.

## Three rules

- **Prices come from the server.** Never take an amount from the browser.
- **Fulfil orders in the webhook**, not on the page the buyer comes back to.
- **Keep the secret key on the server.** The build fails when it is anywhere in the public config, and the server refuses to run when `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is not a publishable key.

## Requirements

| | Version |
| --- | --- |
| Nuxt | 3.21 or newer, 4, and 5 (experimental, Nuxt 5 is a prerelease) |
| Node.js | 22.19 or newer |
| `stripe` | 20 to 23 |
| `@stripe/stripe-js` | 9 or 10. Only needed for the browser part, the example above works without it |

On Nuxt 5, import `defineEventHandler` from `nuxt/server`, it is no auto-import there. More in [Supported versions](./docs/supported-versions.md).

## Coding agents

The package contains instructions for coding agents that fit the installed version: `node_modules/@shooteger/nuxt-stripe/skills/nuxt-stripe/SKILL.md`. Copy the folder `nuxt-stripe` into the skills folder of your agent, or tell your agent to read the file. [llms.txt](./llms.txt) lists all pages.

## Update

[MIGRATION.md](./MIGRATION.md) has the steps from 3.x, from older versions and from `@unlok-co/nuxt-stripe`. The changes of each version are in the [changelog](./CHANGELOG.md).

## Contribute

```bash
pnpm install
pnpm dev          # the playground
pnpm lint
pnpm test
pnpm test:types
pnpm test:e2e     # in a browser, once before: pnpm exec playwright install chromium
pnpm test:matrix  # the packed module on every supported Nuxt version
```

To release, run `pnpm release` on `main`. It runs all checks, sets the version, writes the changelog, pushes the commit and the tag, publishes to npm and makes the release on GitHub. In the end it compares the three.

- You need `pnpm login` and `gh auth login` once.
- The version comes from the commits. Name one to choose it: `pnpm release 4.0.0`.
- `pnpm release --dry-run` shows the version and the changelog, and changes nothing.
- It works in a temporary clone, so you can go on working. Before the push a failure leaves nothing behind. After the push run `pnpm release` again, it finishes the same version.

For a package with provenance, run `pnpm release:prepare`, then the workflow "Release" on GitHub with the new tag, and then `pnpm release`, which only adds the release on GitHub.

## License

[MIT](./LICENCE). Started as a fork of [`@unlok-co/nuxt-stripe`](https://www.npmjs.com/package/@unlok-co/nuxt-stripe) by [`flozero`](https://github.com/flozero/nuxt-stripe), now independent. Not a product of Stripe.

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/@shooteger/nuxt-stripe/latest.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-version-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[npm-downloads-src]: https://img.shields.io/npm/dm/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-downloads-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[license-src]: https://img.shields.io/npm/l/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[license-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[nuxt-src]: https://img.shields.io/badge/Nuxt-18181B?logo=nuxt.js
[nuxt-href]: https://nuxt.com
