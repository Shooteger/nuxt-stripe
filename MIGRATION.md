# Migration

- [From `@unlok-co/nuxt-stripe`](#from-unlok-conuxt-stripe)
- [v3.0 → v3.1](#v30--v31)
- [v2.x → v3.0](#v2x--v30)
- [v1.x → v2.x](#v1x--v2x)

## From `@unlok-co/nuxt-stripe`

`@unlok-co/nuxt-stripe` is archived. This module started as a fork of it, so `useServerStripe(event)`, `useClientStripe()` and `#stripe/server` have the same names.

1. Swap the package. The Stripe packages are peer dependencies here, so you install them yourself and decide on their version:

   ```bash
   npm uninstall @unlok-co/nuxt-stripe
   npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js
   ```

   This installs the latest Stripe versions. To change one thing at a time, install the major versions you use now: `stripe` 17 and `@stripe/stripe-js` 5 or newer are supported. The module needs Nuxt 3.21 or newer and Node.js 22.19 or newer.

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

Read the [v3.0 notes](#v2x--v30) as well: they describe how `useClientStripe()` behaves today.

### What happens to an old config

- A `key` in one of the four places above still works. The module moves the value to the new name, removes `key`, and logs a warning that names the place. If a key is configured with the new name, in `runtimeConfig` or in the module options, that one is used and `key` is ignored. This will be removed in the next major version.
- `nuxt typecheck` reports `key` in `runtimeConfig` as an unknown property, because Nuxt generates these types from the final config.
- A secret key (`sk_...` / `rk_...`) in the public `key` stops the build, as it does in `publishableKey`.
- When one of the old env variables is set and the key is missing, the server logs which name to use. `useServerStripe()` says it in its error as well.

## v3.0 → v3.1

Most apps need no changes. Check these points:

- A publishable key (`pk_...`) or a webhook secret (`whsec_...`) as `secretKey` stops the build. Stripe rejected every request made with it before.
- A secret key anywhere in `runtimeConfig.public` stops the build or the server, not only one in `runtimeConfig.public.stripe`. If this happens to you, the key was sent to every visitor: roll it.
- A leftover `key` from v1 is removed from the Stripe config, and its value is used when there is no key with the new name ([details](#what-happens-to-an-old-config)). Code that reads `useRuntimeConfig().stripe.key` or `useRuntimeConfig().public.stripe.key` must use `secretKey` and `publishableKey`.
- If you `await loadStripe()` in `setup` or in a plugin of a server-rendered page, use the instance it returns. `stripe.value` is set after the hydration now, which avoids a hydration mismatch.

## v2.x → v3.0

Update the package with `npm install @shooteger/nuxt-stripe@latest`, then check the points below. Most apps need no code changes.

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

The only breaking change is the naming of the keys. Since v3.1 the old name `key` is accepted in the config again, with a warning (see [above](#what-happens-to-an-old-config)). In v1 both the server and the client key were just called `key`, which was confusing. Since v2 they are called what they actually are: `secretKey` on the server and `publishableKey` on the client.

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
