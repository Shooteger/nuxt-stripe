# Configuration

Set your keys with environment variables. Everything else is optional.

| Environment variable | What |
| --- | --- |
| `NUXT_STRIPE_SECRET_KEY` | Secret key (`sk_…`) or restricted key (`rk_…`) |
| `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Publishable key (`pk_…`), for the browser |
| `NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM` | Signing secret (`whsec_…`) of the endpoint for your own account |
| `NUXT_STRIPE_WEBHOOK_SECRETS_CONNECT` | Signing secret of the endpoint for connected accounts |

Nuxt reads them when the server starts, so one build works with test and live keys. In development they come from `.env`. In production, set them on your host: a built app does not read `.env`.

## All options

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  stripe: {
    server: {
      // Options of the Stripe client: apiVersion, maxNetworkRetries, timeout, …
      options: { maxNetworkRetries: 2 },
      // More names for signing secrets. `platform` and `connect` always exist
      webhookSecrets: { billing: '' },
    },
    client: {
      // Options of Stripe.js: locale, apiVersion, …
      options: { locale: 'de' },
      load: 'mounted',
      advancedFraudSignals: true,
    },
    security: 'auto',
  },
})
```

| Option | Default | More |
| --- | --- | --- |
| `server.secretKey` | from the environment | |
| `server.options` | `{}` | [All options](https://github.com/stripe/stripe-node#configuration) |
| `server.webhookSecrets` | `{ platform: '', connect: '' }` | [Webhooks](./webhooks.md) |
| `client.publishableKey` | from the environment | |
| `client.options` | `{}` | [All options](https://docs.stripe.com/js/initializing) |
| `client.load` | `'mounted'` | [When it loads](./client.md#when-it-loads) |
| `client.advancedFraudSignals` | `true` | [Consent](./client.md#consent-and-fraud-signals) |
| `security` | not set, only a hint in the terminal | [Security](./security.md) |

`server.options` must be plain data, because it goes through the runtime config. Functions and class instances such as `httpClient` are removed with a warning. If you need them, create the client yourself with `new Stripe(key, options)`.

## Runtime config

The options end up in `runtimeConfig.stripe` (private) and `runtimeConfig.public.stripe`. You can set them there as well. A value in `runtimeConfig` wins over the module option, an empty string does not.

## Key checks

The module looks at the kind of a key and never prints it.

| Mistake | While building | On the running server |
| --- | --- | --- |
| A secret key or signing secret is anywhere in `runtimeConfig.public` or `stripe.client` | The build stops | The server does not start |
| The publishable key is anything else than a publishable key (`pk_…`) | The build stops | The server does not start |
| A publishable key or signing secret is used as secret key | The build stops | An error in the log, and `useServerStripe()` throws |
| A test key next to a live key | A warning | A warning in the log |

The first row covers your own public fields too, for example `runtimeConfig.public.stripeKey`. In two cases the server starts and answers pages with an error 500 instead:

- With Nitro 2 (the default of Nuxt 3 and 4), when the key only arrives after the start. Cloudflare Workers have no environment variables at startup, and a server plugin can load them later.
- On Nuxt 5 with `nitropack`.

Do not log the Stripe client (`console.log(stripe)`): before version 23.3.0, `stripe` prints your secret key with it.

## Imports

All composables and server functions are auto-imports. On the server you can also import them from `#stripe/server`, as the examples do. That works on every host, also without auto-imports.

Types come from the package:

```ts
// file: server/utils/accounts.ts
import type { ServerStripe } from '@shooteger/nuxt-stripe'

export function isLive(account: ServerStripe.Account): boolean {
  return account.charges_enabled && account.payouts_enabled
}
```

`ServerStripe` is the class of the `stripe` package, as a type. `Stripe`, `StripeConstructorOptions`, `StripeElements`, `StripeElement`, `StripePaymentElement`, `StripeError` and `Appearance` are the types of `@stripe/stripe-js`. `NuxtStripeError` and `StripeErrorCode` belong to the [errors of this module](./errors.md). They are only types: compare `error.code`, not `instanceof`.
