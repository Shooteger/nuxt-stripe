# Migration

- [v3.x → v4.0](#v3x--v40)
- [From `@unlok-co/nuxt-stripe`](#from-unlok-conuxt-stripe)
- [v3.0 → v3.1](#v30--v31)
- [v2.x → v3.0](#v2x--v30)
- [v1.x → v2.x](#v1x--v2x)

## v3.x → v4.0

```bash
npm install @shooteger/nuxt-stripe@latest stripe@latest @stripe/stripe-js@latest
```

Leave out `@stripe/stripe-js` if you only use the server part. The names of the package, the config key `stripe`, the environment variables, `useServerStripe(event)`, `useClientStripe()` and `#stripe/server` stay the same. If you only use those, you are probably done. Coming from 3.0, read [v3.0 → v3.1](#v30--v31) as well.

**Check these first:**

1. **Stripe packages.** `stripe` 20 to 23 and `@stripe/stripe-js` 9 or 10 are supported. The API version changes with them, so read the [changelog of Stripe](https://docs.stripe.com/changelog) for the versions you skip. To keep older packages, stay on version 3 of this module.

2. **Search your server code for `stripeAccount`.** Passing it to a single request is dangerous after an update of `stripe`: from version 22 on, `stripe.customers.retrieve(id, { stripeAccount })` reads it as a parameter and not as an option, so the request would run on your own account. The module blocks such a request with `NUXT_STRIPE_E005`. Use a client for that account instead:

   ```ts
   // before
   await stripe.customers.retrieve(id, { stripeAccount })

   // now
   await useServerStripe(event, { stripeAccount }).customers.retrieve(id)
   ```

   `stripeAccount` in `stripe.server.options` stops the build with `NUXT_STRIPE_B007`: every request would run on that account.

3. **The old option name `key` stops the build** with `NUXT_STRIPE_B005`. In 3.1 it was a warning. Use `secretKey` and `publishableKey`.

**The rest, if you use it:**

| Before | Now |
| --- | --- |
| `client.manualClientLoad: true` | `client.load: 'manual'`. The old name still works with a warning, until 5.0 |
| `event.context._stripe` | Removed. Call `useServerStripe(event)` |
| `stripe.on('request', …)` in a route | All requests share one client now, so each call adds one more listener. Use the [hooks](./docs/hooks.md) |
| `loadStripe(key, options)` replaced the configured options | They are merged. To drop a configured option, set it to another value |
| `loadStripe(undefined, { stripeAccount: undefined })` loaded your own account | Returns `null` and logs `NUXT_STRIPE_C004`. Wait for the id, or use `useClientStripe({ stripeAccount })` |
| `isLoading.value = …` | `isLoading` is read-only |
| `stripe.value = …` was visible everywhere | Visible in all components that use the same key, options and account |
| Tests mock `@stripe/stripe-js` | Mock `@stripe/stripe-js/pure` |
| Tests compare error texts | The texts are new. Compare the `code`, see [Errors](./docs/errors.md) |
| TypeScript with `moduleResolution: node` (`node10`) | Use `bundler` or `nodenext`. A Nuxt app does that already |

**Now part of the module,** so you may be able to delete code of your own: [webhooks](./docs/webhooks.md) with signature check and typed events, [`useStripeElements`](./docs/payment-element.md) for the payment form, `status`, `error` and `retry()` of [`useClientStripe`](./docs/client.md), helpers for [Connect](./docs/connect.md), and [tools for tests](./docs/testing.md).

## From `@unlok-co/nuxt-stripe`

`@unlok-co/nuxt-stripe` is archived. This module started as a fork of it, so `useServerStripe(event)`, `useClientStripe()` and `#stripe/server` have the same names.

1. Swap the package. The Stripe packages are peer dependencies here, so you install them yourself and decide on their version:

   ```bash
   npm uninstall @unlok-co/nuxt-stripe
   npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js
   ```

   This installs the latest Stripe versions. The module needs `stripe` 20 or newer, `@stripe/stripe-js` 9 or newer, Nuxt 3.21 or newer and Node.js 22.19 or newer. To change one thing at a time, move to version 3 first (`npm install @shooteger/nuxt-stripe@3`): it also works with `stripe` 17 and `@stripe/stripe-js` 5.

2. Change the name in `modules`:

   ```ts
   export default defineNuxtConfig({
     modules: ["@shooteger/nuxt-stripe"],
   });
   ```

3. Rename the env variables in your `.env` **and on your hosting provider**. The old ones are not read anymore:

   | Old | New |
   | --- | --- |
   | `NUXT_STRIPE_KEY` | `NUXT_STRIPE_SECRET_KEY` |
   | `NUXT_PUBLIC_STRIPE_KEY` | `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |

4. Rename `key` in your `nuxt.config.ts`, or remove it if the key comes from the env variables above:

   | Old | New |
   | --- | --- |
   | `stripe.server.key` | `stripe.server.secretKey` |
   | `stripe.client.key` | `stripe.client.publishableKey` |
   | `runtimeConfig.stripe.key` | `runtimeConfig.stripe.secretKey` |
   | `runtimeConfig.public.stripe.key` | `runtimeConfig.public.stripe.publishableKey` |

5. If your code reads the runtime config itself, use the new names there too: `useRuntimeConfig().public.stripe.key` is `undefined` now.

Read the notes for [v3.0](#v2x--v30), [v3.1](#v30--v31) and [v4.0](#v3x--v40) as well: they describe how `useClientStripe()` behaves today.

### What happens to an old config

- A `key` in one of the four places above stops the build with `NUXT_STRIPE_B005`, and the message names the place. Version 3.1 still accepts it with a warning.
- A secret key (`sk_...` / `rk_...`) anywhere in the public config stops the build too.
- When one of the old env variables is set and the key is missing, the server logs which name to use. `useServerStripe()` says it in its error as well.

## v3.0 → v3.1

Most apps need no changes. Check these points:

- A publishable key (`pk_...`) or a webhook secret (`whsec_...`) as `secretKey` stops the build. Stripe rejected every request made with it before.
- A secret key anywhere in `runtimeConfig.public` stops the build or the server, not only one in `runtimeConfig.public.stripe`. If this happens to you, the key was sent to every visitor: roll it.
- A leftover `key` from v1 is removed from the Stripe config with a warning, and its value is used when there is no key with the new name. Code that reads `useRuntimeConfig().stripe.key` or `useRuntimeConfig().public.stripe.key` must use `secretKey` and `publishableKey`. v4.0 stops the build instead.
- If you `await loadStripe()` in `setup` or in a plugin of a server-rendered page, use the instance it returns. `stripe.value` is set after the hydration now, which avoids a hydration mismatch.

## v2.x → v3.0

Update the package with `npm install @shooteger/nuxt-stripe@3`, then check the points below. Most apps need no code changes.

**Breaking:**

- **Nuxt 3.21 or newer is required.** v3.0 ends below Nuxt 5, v3.1 adds experimental support for it. The declared minimum was 3.1.0 before, but the module is only verified from Nuxt 3.21 on, so the range now says that. On an older Nuxt 3, stay on v2.2.1 or update Nuxt: Nuxt does not stop the build there, it disables the module with a warning, and `useServerStripe` / `useClientStripe` are then missing at runtime.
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

## v1.x → v2.x

The only breaking change is the naming of the keys. Only v3.1 accepts the old name `key` in the config, with a warning (see [above](#what-happens-to-an-old-config)). In v1 both the server and the client key were just called `key`, which was confusing. Since v2 they are called what they actually are: `secretKey` on the server and `publishableKey` on the client.

In v1 you also had to wire the env variables yourself via `process.env` in the config. Since v2, Nuxt picks the keys up automatically from `NUXT_STRIPE_SECRET_KEY` and `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`: no `process.env` in the config needed anymore.

| | v1 | v2 |
| --- | --- | --- |
| Server key (module option / runtime config) | `server.key` | `server.secretKey` |
| Client key (module option / runtime config) | `client.key` | `client.publishableKey` |
| Server env variable | `STRIPE_SECRET_KEY` (manually via `process.env`) | `NUXT_STRIPE_SECRET_KEY` (picked up automatically) |
| Client env variable | `STRIPE_PUBLISHABLE_KEY` (manually via `process.env`) | `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (picked up automatically) |

**To upgrade:**

1. Update the package: `npm install @shooteger/nuxt-stripe@2`
2. In your `.env` (and on your hosting provider), rename `STRIPE_SECRET_KEY` to `NUXT_STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` to `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
3. In your `nuxt.config.ts`, remove the `key: process.env...` lines: the keys are now read from the env variables automatically. If you still want to set them in the config, use the new names `secretKey` / `publishableKey`.

That's it. The composables `useServerStripe(event)` and `useClientStripe()` work exactly the same as in v1, no code changes needed there.
