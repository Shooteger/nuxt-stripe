# A Nuxt module for integrating Stripe

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

With this Nuxt module you can use Stripe easily in your client or server side. Use `useServerStripe(event)` in your server routes and `useClientStripe()` on the client. `@stripe/stripe-js` is optional and only needed if you want to use client-side features of Stripe.

[Release Notes](/CHANGELOG.md) -
[Online playground](https://stackblitz.com/github/Shooteger/nuxt-stripe?file=playground%2Fapp.vue)

## Features

- **Server-side Stripe** via `useServerStripe(event)` — singleton per request context
- **Client-side Stripe** via `useClientStripe()` — wraps `loadStripe` with auto-load or manual mode
- **Runtime config support** — configure via module options or `runtimeConfig`
- **TypeScript first** — full types for both server and client
- **Secret key safety** — a secret key anywhere in the public Stripe config fails the build or stops the server, instead of being sent to the browser
- **Nuxt 3 and 4 compatible** — Nuxt 3.21.0 up to the latest Nuxt 4. Nuxt 5 support is planned and will follow once Nuxt 5 is stable and released

## TypeScript

All Stripe types are re-exported directly from this module. No need to import from `stripe` or `@stripe/stripe-js` separately:

```ts
import type { ServerStripe, Stripe, StripeElements } from '@shooteger/nuxt-stripe'
```

| Type | Source | Description |
| --- | --- | --- |
| `ServerStripe` | `stripe` | Server-side Stripe instance (aliased to avoid collision with client `Stripe`) |
| `Stripe` | `@stripe/stripe-js` | Client-side Stripe.js instance |
| `StripeElements` | `@stripe/stripe-js` | Stripe Elements container |
| `StripeElement` | `@stripe/stripe-js` | Individual Stripe Element |
| `StripePaymentElement` | `@stripe/stripe-js` | Payment Element specifically |

`ServerStripe` is the `stripe` class itself, so it works as the instance type and as the namespace for all Stripe API types:

```ts
import type { ServerStripe } from '@shooteger/nuxt-stripe'

function isLive(account: ServerStripe.Account) {
  return account.charges_enabled && account.payouts_enabled
}

export default defineEventHandler(async (event) => {
  const stripe: ServerStripe = useServerStripe(event)
  const params: ServerStripe.PaymentIntentCreateParams = { amount: 2500, currency: 'eur' }
  return stripe.paymentIntents.create(params)
})
```

It is a type-only export: to create a client yourself, import `Stripe` from `stripe`.

## Installation

One of the changes over the original fork is, that this module uses stripe packages as **peer dependencies**, which gives you full control over which Stripe versions you use and avoids duplicate instances in your project.

```bash
# Server + client side (Stripe Elements, client-side UI)
npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js

# Server side only (webhooks, payment intents, checkout sessions, ...)
npm install @shooteger/nuxt-stripe stripe
```

> **Peer dependency versions:** Both stripe and @stripe/stripe-js are peer dependencies — you control which versions you use and avoid duplicate instances in your project. stripe >= 17.0.0 and @stripe/stripe-js >= 5.0.0 are supported. @stripe/stripe-js is fully optional and only needed for client-side usage.
>
> **Requirements:** Nuxt >= 3.21.0 and < 5 (Nuxt 3 or 4) and Node.js >= 22.19.0. Nuxt 5 support is planned and will follow once Nuxt 5 is stable and released.

Add the module to your `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  modules: ["@shooteger/nuxt-stripe"],
});
```

## Configuration

### Environment Variables

The recommended way to configure keys is via environment variables:

```env
NUXT_STRIPE_SECRET_KEY=sk_test_...
NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

Nuxt picks these up automatically via its [runtime config](https://nuxt.com/docs/guide/going-further/runtime-config) convention.

### Via module options

```ts
export default defineNuxtConfig({
  modules: ["@shooteger/nuxt-stripe"],
  stripe: {
    server: {
      // secretKey is read from NUXT_STRIPE_SECRET_KEY automatically
      options: {
        // https://github.com/stripe/stripe-node#configuration
      },
    },
    client: {
      // publishableKey is read from NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY automatically
      options: {
        // https://stripe.com/docs/js/initializing#init_stripe_js-options
      },
      // manualClientLoad: true, // disable auto-load on mount
    },
  },
});
```

### Via Runtime Config

```ts
export default defineNuxtConfig({
  modules: ["@shooteger/nuxt-stripe"],
  runtimeConfig: {
    stripe: {
      secretKey: "", // NUXT_STRIPE_SECRET_KEY
      options: {},
    },
    public: {
      stripe: {
        publishableKey: "", // NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
        options: {},
      },
    },
  },
});
```

Values from `runtimeConfig` win over the module options. An empty string does not count as a value, so the `""` placeholders above keep a key you set in the module options.

Server `options` travel through the runtime config and must be plain data (strings, numbers, booleans, plain objects). Functions and class instances such as `httpClient` or `httpAgent` are removed, and the module warns about them at build time. If you need those, create the client yourself with `new Stripe(key, options)`.

## Usage

### Server side

Use `useServerStripe(event)` inside any server route or API handler. The Stripe instance is cached per request context, so it is only initialized once per request.

`useServerStripe` is synchronous (no `await` needed) and auto-imported in your `server/` directory. It throws if no secret key is configured or if you call it without the request's `event`, so a missing `NUXT_STRIPE_SECRET_KEY` shows up as a clear error in your server log instead of a failing Stripe request (the client only sees a generic 500). The explicit `import { useServerStripe } from "#stripe/server"` keeps working too, and `#stripe/server` resolves in all generated tsconfigs, including the app one Nuxt 4 uses for typed `$fetch`.

> Do not log the Stripe instance (`console.log(stripe)`): `stripe` before 23.3.0 prints your secret key with it.

```ts
// server/api/payment-intent.post.ts
import { defineEventHandler } from "h3";
import { useServerStripe } from "#stripe/server";

export default defineEventHandler(async (event) => {
  const stripe = useServerStripe(event);

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      currency: "eur",
      amount: 2500, // €25.00
      automatic_payment_methods: { enabled: true },
    });

    return {
      clientSecret: paymentIntent.client_secret,
      error: null,
    };
  } catch (e) {
    // The Stripe error stays in the server log: its message can name the request, the account and
    // a masked key. The browser gets a fixed text
    console.error("Could not create the PaymentIntent:", e instanceof Error ? e.message : e);
    return {
      clientSecret: null,
      error: "Could not create the payment",
    };
  }
});
```

Create payments in a `POST` route (`.post.ts`), not in a `GET` route. Every call creates a PaymentIntent with a client secret for one visitor. A route rule that caches `GET` requests (`"/**": { swr: 60 }`) or a CDN would hand the same client secret to every visitor.

### Client side

`useClientStripe()` wraps `loadStripe` and exposes a reactive `stripe` ref. By default, Stripe loads automatically when the component mounts.

```vue
<script setup lang="ts">
const { stripe, isLoading } = useClientStripe();
</script>

<template>
  <div v-if="isLoading">Loading Stripe...</div>
  <div v-else-if="stripe">Stripe ready</div>
</template>
```

The composable returns:

| Property     | Type                  | Description                         |
| ------------ | --------------------- | ----------------------------------- |
| `stripe`     | `Ref<Stripe \| null>` | The Stripe.js instance              |
| `isLoading`  | `Ref<boolean>`        | Whether the shared instance is currently loading |
| `loadStripe` | `(key?, options?) => Promise<Stripe \| null>` | Load Stripe.js (see below) |

`loadStripe()` without arguments loads the shared instance from your config, stores it in `stripe` and returns it. Calls that happen at the same time share one load. Pass a different publishable key or other options to get a separate instance; the shared `stripe` ref and `isLoading` are left untouched:

```ts
const { loadStripe } = useClientStripe();

// Stripe Connect (direct charges): an instance that acts on the connected account
const connectedStripe = await loadStripe(undefined, { stripeAccount: "acct_123" });
```

Things to know:

- Calling `loadStripe` again with the same key and options returns the same instance, so you do not create a new Stripe instance on every mount.
- Explicit options replace the configured `client.options`, they are not merged with them.
- Use `@click="loadStripe()"` in templates. A bare `@click="loadStripe"` passes the click event as key: that is ignored at runtime, but it does not type-check.
- A secret key (`sk_...` / `rk_...`) or webhook secret (`whsec_...`) is never passed to Stripe.js. `loadStripe` logs an error and returns `null`. The build fails if one is set anywhere in the public Stripe config (`stripe.client` / `runtimeConfig.public.stripe`), and the server refuses to start if one arrives through an env variable such as `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. This also holds for a key with other text around it (quotes kept by `docker run --env-file`, `Bearer `, the name of the variable). The config is checked again before every page is rendered: hosts that only know the environment during a request (Cloudflare Workers with a compatibility date before 2025-04-01) answer with a 500 instead of the page.
- If you load Stripe with a key from your API and assign it (`stripe.value = await loadStripe(key)`), `loadStripe()` without arguments returns that instance.
- The automatic load is registered with `onMounted`, so it only happens when `useClientStripe()` is called synchronously in a component's `setup`. In plugins, middleware or after an `await`, call `loadStripe()` yourself.
- During SSR `loadStripe()` returns `null` right away and `isLoading` stays `false`: Stripe.js only exists in the browser.
- `stripe` and `isLoading` are shared across your app, but they are not part of the Nuxt payload (`useState`): a Stripe.js instance cannot be serialized.

#### Manual load

If you want to control when Stripe loads (e.g. only on the checkout page), set `manualClientLoad: true` in your config and call `loadStripe()` yourself. It fills the shared `stripe` ref as well:

```ts
// nuxt.config.ts
stripe: {
  client: {
    manualClientLoad: true,
    // publishableKey is read from NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY automatically
  },
}
```

```ts
const { loadStripe, stripe } = useClientStripe();

// Load only when needed; afterwards `stripe.value` is set in every component using useClientStripe()
await loadStripe();
```

#### Full payment flow example

```vue
<script setup lang="ts">
const { stripe } = useClientStripe();

// `immediate`: the instance may already be loaded by another component
watch(stripe, async (instance) => {
  if (!instance) return;

  const { clientSecret, error } = await $fetch("/api/payment-intent", { method: "POST" });
  if (!clientSecret) {
    console.error(error);
    return;
  }

  const elements = instance.elements({ clientSecret });
  const paymentElement = elements.create("payment");
  paymentElement.mount("#payment-element");
}, { immediate: true });
</script>

<template>
  <div id="payment-element" />
</template>
```

## Migration

### v2.x → v3.0

Update the package with `npm install @shooteger/nuxt-stripe@latest`, then check the points below. Most apps need no code changes.

**Breaking:**

- **Nuxt 3.21 or newer is required, below Nuxt 5.** Nuxt 5 support is planned and will follow once Nuxt 5 is stable and released. The declared minimum was 3.1.0 before, but the module is only verified from Nuxt 3.21 on, so the range now says that. On an older Nuxt 3, stay on v2.2.1 or update Nuxt: Nuxt does not stop the build there, it disables the module with a warning, and `useServerStripe` / `useClientStripe` are then missing at runtime.
- **`useState('stripe-client')` and `useState('stripe-client-loading')` are gone.** The Stripe.js instance and the loading flag are no longer stored in the Nuxt payload state, because a Stripe.js instance cannot be serialized. If you read these keys directly, use the refs returned by `useClientStripe()` instead:

  ```ts
  // before
  const stripe = useState("stripe-client");

  // now
  const { stripe, isLoading } = useClientStripe();
  ```

- **`loadStripe(key)` or `loadStripe(undefined, options)` no longer fills the shared `stripe` ref** when the key or options differ from your config. In v2.2.1 the first such call (for example with a key fetched at runtime and no `publishableKey` configured) ended up in the shared ref. Use the returned instance, or assign it yourself:

  ```ts
  const { stripe, loadStripe } = useClientStripe();

  const instance = await loadStripe(keyFromApi);
  stripe.value = instance; // only if other components should see it through `stripe`
  ```

**Fixed:**

- `ServerStripe.Account`, `ServerStripe.Event` and the other namespace types resolve again (TS2702 in v2.2.1).
- Concurrent `loadStripe()` calls all get the instance. With `manualClientLoad: true` the later callers got `null` before.
- `stripe.value` is the Stripe.js instance itself, not a Vue proxy of it, so it is identical to what `loadStripe()` returns.
- `@nuxt/kit` is a dependency of the module now, so it resolves in strict installs (pnpm without hoisting).

**Behaviour changes:**

- `useServerStripe(event)` throws a clear error when no secret key is configured or when it is called without the `event`. It only logged a warning before and then failed inside `stripe`.
- With `manualClientLoad: true`, `loadStripe()` without arguments now fills the shared `stripe` ref. Assigning the result yourself (`stripe.value = await loadStripe()`) still works but is no longer needed.
- `loadStripe(otherKey)` or `loadStripe(undefined, options)` after the default instance was loaded returns a separate instance for that key and options. v2.2.1 ignored the arguments there and returned the default instance. Repeated calls with the same key and options return the same instance.
- A secret key (`sk_...` / `rk_...`) as `publishableKey` fails the build, or stops the server at startup when it comes from `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, and `loadStripe` refuses to pass one to Stripe.js.
- `isLoading` only describes the shared instance. Loading a separate instance (another key or other options) no longer sets it.
- During SSR `loadStripe()` returns `null` right away without touching `isLoading`.
- Functions and class instances in `stripe.server.options` are removed with a build warning. They were passed on as broken plain objects before.
- In the config, an empty string in `runtimeConfig` no longer overrides a key set in the module options, and arrays in `options` are replaced instead of concatenated.

### v1.x → v2.x

The only breaking change is the naming of the keys. In v1 both the server and the client key were just called `key`, which was confusing. Since v2 they are called what they actually are: `secretKey` on the server and `publishableKey` on the client.

In v1 you also had to wire the env variables yourself via `process.env` in the config. Since v2, Nuxt picks the keys up automatically from `NUXT_STRIPE_SECRET_KEY` and `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` — no `process.env` in the config needed anymore.

| | v1 | v2 |
| --- | --- | --- |
| Server key (module option / runtime config) | `server.key` | `server.secretKey` |
| Client key (module option / runtime config) | `client.key` | `client.publishableKey` |
| Server env variable | `STRIPE_SECRET_KEY` (manually via `process.env`) | `NUXT_STRIPE_SECRET_KEY` (picked up automatically) |
| Client env variable | `STRIPE_PUBLISHABLE_KEY` (manually via `process.env`) | `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (picked up automatically) |

**To upgrade:**

1. Update the package: `npm install @shooteger/nuxt-stripe@latest`
2. In your `.env` (and on your hosting provider), rename `STRIPE_SECRET_KEY` to `NUXT_STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` to `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
3. In your `nuxt.config.ts`, remove the `key: process.env...` lines — the keys are now read from the env variables automatically. If you still want to set them in the config, use the new names `secretKey` / `publishableKey`.

That's it. The composables `useServerStripe(event)` and `useClientStripe()` work exactly the same as in v1, no code changes needed there.

## Development

```bash
# Install dependencies
pnpm install

# Prepare dev environment (run this first)
pnpm dev:prepare

# Start playground
pnpm dev

# Build module
pnpm prepack

# Run tests
pnpm test

# Run type checks
pnpm test:types

# Lint
pnpm lint

# Release
pnpm release
```

## License

[MIT](./LICENCE) — Originally forked from [`@unlok-co/nuxt-stripe`](https://www.npmjs.com/package/@unlok-co/nuxt-stripe) by [`flozero`](https://github.com/flozero/nuxt-stripe), now partly rewritten and independently maintained.

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/@shooteger/nuxt-stripe/latest.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-version-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[npm-downloads-src]: https://img.shields.io/npm/dm/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[npm-downloads-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[license-src]: https://img.shields.io/npm/l/@shooteger/nuxt-stripe.svg?style=flat&colorA=18181B&colorB=28CF8D
[license-href]: https://npmjs.com/package/@shooteger/nuxt-stripe
[nuxt-src]: https://img.shields.io/badge/Nuxt-18181B?logo=nuxt.js
[nuxt-href]: https://nuxt.com
