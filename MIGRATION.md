# Migration

Only what you have to change. If you skip a version, do its section too. What is new is in the [changelog](./CHANGELOG.md).

- [v3 → v4](#v3--v4)
- [v2 → v3](#v2--v3)
- [v1 → v2](#v1--v2)
- [From `@unlok-co/nuxt-stripe`](#from-unlok-conuxt-stripe)

## v3 → v4

```bash
npm install @shooteger/nuxt-stripe@4 stripe@latest @stripe/stripe-js@latest
```

Needs `stripe` 20 or newer and, if you use it, `@stripe/stripe-js` 9 or newer. Check the [Stripe changelog](https://docs.stripe.com/changelog) for the versions you skip.

Search your code for the left column. No match: you are done.

**Config**

| Old | New |
| --- | --- |
| `key` in `server` or `client` | `server.secretKey`, `client.publishableKey`. `key` stops the build |
| `client.publishableKey` with anything else than a plain `pk_...` key | The plain key. Anything else stops the build or the server |
| A secret key anywhere in `runtimeConfig.public` | Remove it and roll the key. It stops the build or the server |
| `client.manualClientLoad: true` | `client.load: 'manual'` |
| `stripeAccount` or `stripeContext` in `server.options` | `useServerStripe(event, { stripeAccount })` |

**Server**

| Old | New |
| --- | --- |
| `stripe.customers.retrieve(id, { stripeAccount })`, the same for every other method | `useServerStripe(event, { stripeAccount }).customers.retrieve(id)` |
| `apiKey` in the options of a request | `new Stripe(apiKey)` |
| `host` in the options of a request | `stripe.server.options.host` |
| `event.context._stripe` | `useServerStripe(event)` |
| `stripe.on('request', …)` in a route | The [hook](./docs/hooks.md) `stripe:request` |

**Browser**

| Old | New |
| --- | --- |
| `loadStripe(key, options)` to drop configured options | Options are merged now: overwrite each one |
| `loadStripe(undefined, { stripeAccount })` with an empty account | Returns `null` now: wait for the account id |
| `stripe.value` after `await loadStripe()` in `setup` or a plugin | The return value of `loadStripe()` |
| `stripe.value = …`, read in another component | Use the same key and options in both components |
| `isLoading.value = …` | Remove it, `isLoading` is read-only |

**Tests and TypeScript**

| Old | New |
| --- | --- |
| Mock of `@stripe/stripe-js` | Mock `@stripe/stripe-js/pure` |
| Check of an error text of this module | Check `error.code`, see [Errors](./docs/errors.md) |
| `moduleResolution: node` | `bundler` or `nodenext` |

## v2 → v3

```bash
npm install @shooteger/nuxt-stripe@3
```

Needs Nuxt 3.21 or newer.

| Old | New |
| --- | --- |
| `useState('stripe-client')` | `useClientStripe().stripe` |
| `useState('stripe-client-loading')` | `useClientStripe().isLoading` |
| `stripe.value` after `loadStripe(otherKey)` or `loadStripe(undefined, options)` | The return value of `loadStripe()` |
| `useServerStripe()` without `event` or without a secret key | Pass `event` and set the key, it throws now |
| Functions or class instances in `server.options`, for example `httpClient` | `new Stripe(key, options)` |

## v1 → v2

```bash
npm install @shooteger/nuxt-stripe@2
```

1. Rename the env variables, also on your host:

   | Old | New |
   | --- | --- |
   | `STRIPE_SECRET_KEY` | `NUXT_STRIPE_SECRET_KEY` |
   | `STRIPE_PUBLISHABLE_KEY` | `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |

2. Remove `key: process.env…` from `stripe.server` and `stripe.client` in `nuxt.config.ts`. Nuxt reads the variables itself.

## From `@unlok-co/nuxt-stripe`

1. Swap the package:

   ```bash
   npm uninstall @unlok-co/nuxt-stripe
   npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js
   ```

   Needs Nuxt 3.21, Node.js 22.19, `stripe` 20 and `@stripe/stripe-js` 9, or newer.

2. In `nuxt.config.ts`, change the name in `modules` to `@shooteger/nuxt-stripe`.

3. Rename the env variables, also on your host:

   | Old | New |
   | --- | --- |
   | `NUXT_STRIPE_KEY` | `NUXT_STRIPE_SECRET_KEY` |
   | `NUXT_PUBLIC_STRIPE_KEY` | `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |

4. Rename `key` in your config, and where your code reads it:

   | Old | New |
   | --- | --- |
   | `stripe.server.key` | `stripe.server.secretKey` |
   | `stripe.client.key` | `stripe.client.publishableKey` |
   | `runtimeConfig.stripe.key` | `runtimeConfig.stripe.secretKey` |
   | `runtimeConfig.public.stripe.key` | `runtimeConfig.public.stripe.publishableKey` |

5. Do the tables of [v3 → v4](#v3--v4) and [v2 → v3](#v2--v3).

`useServerStripe(event)`, `useClientStripe()` and `#stripe/server` keep their names.
