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
- **Secret key safety** — a secret key anywhere in the public runtime config fails the build or stops the server, instead of being sent to the browser. Swapped keys and mixed test and live keys are reported too
- **Nuxt 3, 4 and 5** — one package for Nuxt 3.21.0 up to the latest Nuxt 4, and experimentally for the Nuxt 5 alpha ([supported versions](#supported-versions))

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
> **Requirements:** Nuxt >= 3.21.0 and Node.js >= 22.19.0, see [supported versions](#supported-versions).

Add the module to your `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  modules: ["@shooteger/nuxt-stripe"],
});
```

### Supported versions

CI installs, builds and runs the packed module on each of these:

| Nuxt | Server | Status |
| --- | --- | --- |
| 3.21.0 and newer | Nitro 2 | Supported. Nuxt 3 itself is end of life since July 31, 2026 |
| 4.x | Nitro 2 (default) | Supported |
| 4.7 and newer | Nitro 3 (`nitro` installed) | Experimental |
| 5.0.0-alpha | Nitro 3 (default) | Experimental |
| 5.0.0-alpha | Nitro 2 (`nitropack` and `@nuxt/nitropack-server`) | Experimental |

Experimental means: it works with the versions available today, but Nuxt 5 and Nitro 3 are prereleases and can still change in a way that breaks the module.

On Nuxt 5:

- Import `defineEventHandler` yourself, Nuxt 5 does not auto-import it anymore. Use `nuxt/server` (Nuxt 4.6 and newer) or `h3`. `useServerStripe(event)` accepts the event of both and is still auto-imported.
- With `nitropack`, Nuxt logs `NUXT_B8024` and `NUXT_B1040` for this module. Both are about the released versions of `@nuxt/kit`. The secret key check works there, but it answers pages with an error 500 instead of stopping the server. `nuxt typecheck` does not find the auto-import of `useServerStripe` on this setup: import it from `#stripe/server`.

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

### Key checks

The module looks at the kind of a key, never prints it, and reports these mistakes:

| Mistake | In the config | In an env variable of the running server |
| --- | --- | --- |
| Secret key or webhook secret anywhere in `runtimeConfig.public` or `stripe.client` | The build fails | The server does not start |
| Publishable key (`pk_...`) or webhook secret as secret key | The build fails | Error in the log, `useServerStripe()` throws |
| Test key and live key mixed | Warning | Warning in the log |

Restricted keys (`rk_...`) and organization keys (`sk_org_...`) are treated like secret keys. This covers your own public fields too, for example `runtimeConfig.public.stripeKey`.

With Nitro 2 (the default of Nuxt 3 and 4), a secret key that only arrives after the start answers pages with an error 500 instead. This happens on Cloudflare Workers, which have no environment variables at startup, and when a server plugin loads the environment.

### Merging

Values from `runtimeConfig` win over the module options. An empty string does not count as a value, so the `""` placeholders above keep a key you set in the module options.

Server `options` travel through the runtime config and must be plain data (strings, numbers, booleans, plain objects). Functions and class instances such as `httpClient` or `httpAgent` are removed, and the module warns about them at build time. If you need those, create the client yourself with `new Stripe(key, options)`.

## Usage

### Server side

Use `useServerStripe(event)` inside any server route or API handler. The Stripe instance is cached per request context, so it is only initialized once per request.

`useServerStripe` is synchronous (no `await` needed) and auto-imported in your `server/` directory. It throws if no secret key is configured, if the configured key is a publishable key, or if you call it without the request's `event`, so a missing `NUXT_STRIPE_SECRET_KEY` shows up as a clear error in your server log instead of a failing Stripe request (the client only sees a generic 500). The explicit `import { useServerStripe } from "#stripe/server"` keeps working too, and `#stripe/server` resolves in all generated tsconfigs, including the app one Nuxt 4 uses for typed `$fetch`.

> Do not log the Stripe instance (`console.log(stripe)`): `stripe` before 23.3.0 prints your secret key with it.

```ts
// server/api/payment-intent.get.ts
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
    // Do not return the raw Stripe error: it carries request details the browser has no use for
    return {
      clientSecret: null,
      error: e instanceof Error ? e.message : "Could not create the payment",
    };
  }
});
```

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
- A secret key (`sk_...` / `rk_...`) or webhook secret (`whsec_...`) is never passed to Stripe.js. `loadStripe` logs an error and returns `null`. See [key checks](#key-checks) for what happens when one is configured.
- If you load Stripe with a key from your API and assign it (`stripe.value = await loadStripe(key)`), `loadStripe()` without arguments returns that instance.
- The automatic load is registered with `onMounted`, so it only happens when `useClientStripe()` is called synchronously in a component's `setup`. In plugins, middleware or after an `await`, call `loadStripe()` yourself.
- While a server-rendered page hydrates, `stripe` and `isLoading` keep the values the server rendered, otherwise Vue reports a hydration mismatch. If you `await loadStripe()` in `setup` or in a plugin, use the instance it returns: `stripe.value` is set right after the hydration. In `onMounted` and event handlers, `stripe.value` is set as soon as `loadStripe()` resolves.
- A lazily hydrated component (`hydrate-on-visible` and similar) can hydrate when the shared instance is already loaded, and then differs from the HTML of the server. Wrap the part that depends on `stripe` in `<ClientOnly>` there.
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
onMounted(() => loadStripe());
```

#### Full payment flow example

```vue
<script setup lang="ts">
const { stripe } = useClientStripe();

// `immediate`: the instance may already be loaded by another component
watch(stripe, async (instance) => {
  if (!instance) return;

  const { clientSecret, error } = await $fetch("/api/payment-intent");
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

## Content Security Policy

Stripe.js loads frames from Stripe and calls the Stripe API from the browser. With [`nuxt-security`](https://nuxt-security.vercel.app), allow both:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["nuxt-security", "@shooteger/nuxt-stripe"],
  security: {
    headers: {
      // The default `credentialless` blocks frames of other sites that do not opt in
      crossOriginEmbedderPolicy: "unsafe-none",
      contentSecurityPolicy: {
        "frame-src": ["https://js.stripe.com", "https://*.js.stripe.com", "https://hooks.stripe.com"],
        "connect-src": ["'self'", "https://api.stripe.com"],
      },
    },
  },
});
```

Add your own hosts to `connect-src` and `frame-src`, both replace the fallback to `default-src`. The script itself needs no entry: the default `script-src` of `nuxt-security` has `'strict-dynamic'`, which covers scripts added by your app. Without it, add `https://js.stripe.com` and `https://*.js.stripe.com` to `script-src`. Other Stripe products need more hosts, see [Stripe's list](https://docs.stripe.com/security/guide#content-security-policy).

## Migration

[MIGRATION.md](/MIGRATION.md) covers the move from `@unlok-co/nuxt-stripe` and from v1.x and v2.x of this module.

Coming from one of the first two? The old name `key` still works in the config: the module moves it to `secretKey` / `publishableKey` and logs a warning with the new name. The old env variables `NUXT_STRIPE_KEY` and `NUXT_PUBLIC_STRIPE_KEY` are not read anymore, rename them to `NUXT_STRIPE_SECRET_KEY` and `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.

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

# Install, build and run the packed module on every supported Nuxt version
# (or only some: pnpm test:matrix nuxt-4 nuxt-5-nitro-3)
pnpm test:matrix

# Lint
pnpm lint

# Release from this machine
pnpm release

# Or: version, changelog and tag only, then run the "Release" workflow on GitHub with the new tag.
# It publishes with npm trusted publishing and provenance
pnpm release:prepare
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
