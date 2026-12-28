# @shooteger/nuxt-stripe

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

[Stripe](https://stripe.com) for Nuxt 3, 4 and 5 (experimental).

## Install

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
# .env, with the keys from https://dashboard.stripe.com/test/apikeys
NUXT_STRIPE_SECRET_KEY=sk_test_...
NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

Use it on the server:

```ts
// file: server/api/balance.get.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const balance = await useServerStripe(event).balance.retrieve()
  return { livemode: balance.livemode }
})
```

Next: [your first payment](./docs/getting-started.md).

You need at least Nuxt 3.21, Node.js 22.19, `stripe` 20 and `@stripe/stripe-js` 9. If you only use the server part, you don't need `@stripe/stripe-js`.

A brand new Stripe version? It is not blocked, you just see a warning that we have not tested it yet. More in [Supported versions](./docs/supported-versions.md).

## Features

- **Server:** typed Stripe client, one line in every route
- **Webhooks:** checked signature, typed events, protection against duplicates
- **Payment form:** Payment Element with `useStripeElements`, with 3D Secure, wallets and dark mode
- **Connect:** onboarding, account state, embedded components, and no request on the wrong account
- **Subscriptions and Checkout:** ready to copy examples
- **Safe keys:** the build stops when a secret key would reach the browser
- **Clear errors:** a text you can show to the buyer, and a code for every mistake
- **DevTools:** see webhooks and requests, send events again, start the Stripe CLI with one click, check connected accounts
- **Coding agents:** MCP tools, a skill and `llms.txt`
- **Tests:** payments and webhooks without a Stripe account
- **Monitoring:** hooks for every request and webhook
- **Security modules:** works with `nuxt-security` and `nuxt-csurf`
- **Everywhere:** Nuxt 3, 4 and 5 (experimental), Node.js and Cloudflare Workers

## Upgrade

| Coming from an older version? | |
| --- | --- |
| [MIGRATION](./MIGRATION.md) | Step by step from v3, v2 or v1 |
| [CHANGELOG](./CHANGELOG.md) | What is new in each version |

## Documents

| Payments | |
| --- | --- |
| [Getting started](./docs/getting-started.md) | Your first payment |
| [Checkout](./docs/checkout.md) | Payment page of Stripe, with orders |
| [Subscriptions](./docs/subscriptions.md) | Subscribe, renew, cancel |
| [Payment Element](./docs/payment-element.md) | Payment form in your own page |
| [Webhooks](./docs/webhooks.md) | Handle events of Stripe |
| [Connect](./docs/connect.md) | Payments for other businesses |

| Reference | |
| --- | --- |
| [Configuration](./docs/configuration.md) | Options and environment variables |
| [Stripe.js](./docs/client.md) | `useClientStripe` |
| [Hooks](./docs/hooks.md) | Monitoring |
| [Errors](./docs/errors.md) | All codes, and what to show the buyer |
| [Security](./docs/security.md) | Content Security Policy, `nuxt-security`, `nuxt-csurf` |
| [Testing](./docs/testing.md) | Test without a Stripe account |
| [DevTools](./docs/devtools.md) | Panel, Stripe CLI, MCP tools |
| [Supported versions](./docs/supported-versions.md) | Nuxt, Nitro, Node.js, Stripe |

Recipes: event store with [Postgres or Supabase](./docs/recipes/event-store-postgres.md) or [Redis](./docs/recipes/event-store-redis.md), [own Stripe keys per tenant](./docs/recipes/tenant-keys.md).

For coding agents: [SKILL](./skills/nuxt-stripe/SKILL.md) is part of the package, [llms.txt](./llms.txt) lists all pages.

## Contribute

Pull requests are welcome, see [CONTRIBUTING](./CONTRIBUTING.md). The [playground](./playground) needs no Stripe account. Found a security problem? See [SECURITY](./SECURITY.md).

## License

[MIT](./LICENCE)

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/@shooteger/nuxt-stripe/latest.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-version-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[npm-downloads-src]: https://img.shields.io/npm/dm/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-downloads-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[license-src]: https://img.shields.io/npm/l/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[license-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[nuxt-src]: https://img.shields.io/badge/Nuxt-18181B?logo=nuxt.js
[nuxt-href]: https://nuxt.com
