# Migration

Find your version and work through the steps from there. If you skip a version, do the steps of that one too.

- [From v3 to v4](#from-v3-to-v4)
- [From v2 to v3](#from-v2-to-v3)
- [From v1 to v2](#from-v1-to-v2)
- [From `@unlok-co/nuxt-stripe`](#from-unlok-conuxt-stripe)

In the examples, `-` is your old code and `+` is the new code.

## From v3 to v4

### 1. Update the packages

```bash
npm install @shooteger/nuxt-stripe@4 stripe@latest @stripe/stripe-js@latest
```

You need `stripe` 20 or newer and `@stripe/stripe-js` 9 or newer. If you only use the server part, leave out `@stripe/stripe-js`.

Stripe changes its API in new major versions. Read the [Stripe changelog](https://docs.stripe.com/changelog) for the versions you skip.

### 2. Check your keys

You now get an error when a key is in the wrong place:

- `publishableKey` must be your `pk_...` key, without quotes or spaces in it.
- `secretKey` must be your `sk_...` or `rk_...` key.
- No secret key may be in `runtimeConfig.public`. If yours was there, every visitor could read it. Create a new key in the Stripe Dashboard.

If your config still has the very old name `key`, rename it:

```diff
  stripe: {
    server: {
-     key: '...',
+     secretKey: '...',
    },
    client: {
-     key: '...',
+     publishableKey: '...',
    },
  }
```

### 3. Using Stripe Connect?

Search your server code for `stripeAccount`. Pass it to `useServerStripe`, not to the single request:

```diff
- const stripe = useServerStripe(event)
- await stripe.customers.retrieve(id, { stripeAccount })
+ const stripe = useServerStripe(event, { stripeAccount })
+ await stripe.customers.retrieve(id)
```

If `stripeAccount` is in `stripe.server.options`, remove it there and pass it the same way.

In the browser, wait until you have the account id. With an empty `stripeAccount`, `loadStripe()` now returns `null`.

### 4. Only if you use one of these

Search your project for the names. If you find nothing, you are done.

**`manualClientLoad`** has a new name:

```diff
  stripe: {
    client: {
-     manualClientLoad: true,
+     load: 'manual',
    },
  }
```

**`event.context._stripe`** is gone:

```diff
- const stripe = event.context._stripe
+ const stripe = useServerStripe(event)
```

**`stripe.on('request')`** in a route: all requests share one Stripe client now, so every call would add one more listener. Use the hook `stripe:request` in a server plugin, see [Hooks](./docs/hooks.md).

**`apiKey` in a single request** is blocked. Create a client for the other key:

```diff
- await useServerStripe(event).customers.list({}, { apiKey })
+ await new Stripe(apiKey).customers.list()
```

**`host` in a single request** is blocked too. Set it once in `stripe.server.options.host`.

**`stripe.value` right after `loadStripe()`** in `setup` or in a plugin can still be `null`. Use what `loadStripe()` returns:

```diff
- await loadStripe()
- stripe.value.elements()
+ const instance = await loadStripe()
+ instance?.elements()
```

**`loadStripe(key, options)`**: your options are now added to the ones in `nuxt.config.ts`. Before, they replaced them.

**`stripe.value = ...`**: other components only see this instance if they use the same key and options.

**`isLoading.value = ...`**: remove it, `isLoading` is read-only.

**Tests**: mock `@stripe/stripe-js/pure` instead of `@stripe/stripe-js`. The error texts have changed, so check `error.code` instead.

**`moduleResolution: node`** in your `tsconfig.json`: change it to `bundler`.

## From v2 to v3

### 1. Update the packages

```bash
npm install @shooteger/nuxt-stripe@3
```

You need Nuxt 3.21 or newer.

### 2. Pass the event

`useServerStripe()` now throws an error without the event or without a secret key:

```diff
- const stripe = useServerStripe()
+ const stripe = useServerStripe(event)
```

### 3. Only if you use one of these

**`useState('stripe-client')`** or **`useState('stripe-client-loading')`**:

```diff
- const stripe = useState('stripe-client')
- const isLoading = useState('stripe-client-loading')
+ const { stripe, isLoading } = useClientStripe()
```

**`loadStripe()` with another key or other options** no longer changes `stripe.value`. Use what it returns:

```diff
- await loadStripe(otherKey)
- stripe.value.elements()
+ const instance = await loadStripe(otherKey)
+ instance?.elements()
```

**Functions in `stripe.server.options`**, for example `httpClient`, are removed. Create the client yourself with `new Stripe(key, options)`.

## From v1 to v2

### 1. Update the package

```bash
npm install @shooteger/nuxt-stripe@2
```

### 2. Rename the variables

Do this in your `.env` and on your server:

```diff
- STRIPE_SECRET_KEY=sk_...
- STRIPE_PUBLISHABLE_KEY=pk_...
+ NUXT_STRIPE_SECRET_KEY=sk_...
+ NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_...
```

### 3. Remove the keys from `nuxt.config.ts`

Nuxt reads the new variables by itself:

```diff
  stripe: {
-   server: { key: process.env.STRIPE_SECRET_KEY },
-   client: { key: process.env.STRIPE_PUBLISHABLE_KEY },
  }
```

## From `@unlok-co/nuxt-stripe`

`useServerStripe(event)`, `useClientStripe()` and `#stripe/server` keep their names.

### 1. Change the package

```bash
npm uninstall @unlok-co/nuxt-stripe
npm install @shooteger/nuxt-stripe stripe @stripe/stripe-js
```

You need Nuxt 3.21, Node.js 22.19, `stripe` 20 and `@stripe/stripe-js` 9, or newer versions.

```diff
  // nuxt.config.ts
- modules: ['@unlok-co/nuxt-stripe'],
+ modules: ['@shooteger/nuxt-stripe'],
```

### 2. Rename the variables

Do this in your `.env` and on your server:

```diff
- NUXT_STRIPE_KEY=sk_...
- NUXT_PUBLIC_STRIPE_KEY=pk_...
+ NUXT_STRIPE_SECRET_KEY=sk_...
+ NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_...
```

### 3. Rename `key` in your config

You can also remove both lines, if the keys are in the variables above.

```diff
  stripe: {
    server: {
-     key: '...',
+     secretKey: '...',
    },
    client: {
-     key: '...',
+     publishableKey: '...',
    },
  }
```

If you have set the keys in `runtimeConfig`, or read them from there, use the same new names:

```diff
- useRuntimeConfig().public.stripe.key
+ useRuntimeConfig().public.stripe.publishableKey
```

### 4. Do the other steps

Look through [v2 to v3](#from-v2-to-v3) and [v3 to v4](#from-v3-to-v4), without the install steps.
