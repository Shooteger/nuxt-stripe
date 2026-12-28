# Stripe.js in the browser

`useClientStripe()` loads Stripe.js and gives you the instance. For a payment form, use [`useStripeElements`](./payment-element.md), it calls this one for you.

You need `@stripe/stripe-js` and `NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.

```vue
<!-- file: app/components/StripeState.vue -->
<script setup lang="ts">
const { status, error, retry } = useClientStripe()
</script>

<template>
  <p v-if="status === 'loading'">Loading the payment form.</p>
  <p v-else-if="error" role="alert">
    {{ classifyStripeError(error).message }}
    <button @click="retry()">Try again</button>
  </p>
</template>
```

| Returned | |
| --- | --- |
| `stripe` | The Stripe.js instance, `null` until it is loaded |
| `status` | `idle`, `loading`, `ready` or `error` |
| `error` | Why loading failed, with a [code](./errors.md). `null` otherwise |
| `isLoading` | `status === 'loading'` |
| `loadStripe(key?, options?)` | Loads now, resolves to the instance or `null`. Never rejects |
| `retry()` | Loads again after an error |

All components that use the same key and options share one instance and load it once. On the server, `stripe` is always `null` and `status` is `idle`.

`error.message` is a text for developers. Show `classifyStripeError(error).message` to your visitors.

### Report a loading error

`loadStripe()` never rejects, so there is nothing to catch. Watch `error` instead. `error.cause` is the original error:

```ts
// file: app/composables/useStripeErrorReport.ts
import type { NuxtStripeError } from '@shooteger/nuxt-stripe'

export function useStripeErrorReport(report: (error: NuxtStripeError) => void) {
  const { error } = useClientStripe()
  watch(error, (value) => {
    if (value) report(value)
  }, { immediate: true })
}
```

Call it in `setup`, for example with `error => Sentry.captureException(error)`. Sentry adds the `cause` by itself.

## When it loads

| `stripe.client.load` | |
| --- | --- |
| `'mounted'` (default) | When the first component that uses `useClientStripe()` is mounted |
| `'manual'` | When you call `loadStripe()`. `useStripeElements` still loads it as soon as it has a client secret |
| `'global'` | On every page. Stripe recommends this, because its fraud detection sees more |

One component can decide for itself: `useClientStripe({ load: 'manual' })`.

Automatic loading needs a component. In a plugin, in middleware, or after an `await`, call `loadStripe()`.

While a page from the server hydrates, `stripe` stays `null` and `status` stays `idle`, because the server has rendered them like this. They change when the component is mounted. If you `await loadStripe()` in `setup` or in a plugin, use the instance it returns. In `onMounted` and in event handlers, `stripe` is set as soon as `loadStripe()` resolves.

## Consent and fraud signals

Stripe.js collects signals about the visitor to detect fraud. To turn them off, for example until you have consent:

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  stripe: {
    client: { advancedFraudSignals: false },
  },
})
```

This is decided once, before Stripe.js loads. To load nothing at all without consent, use `load: 'manual'`.

## A connected account

```ts
const { stripe } = useClientStripe({ stripeAccount: () => seller.value?.stripeAccount })
```

- While the value is empty, nothing loads and `stripe` is `null`. It is never the instance of the platform.
- When the value changes, `stripe` belongs to the new account at once.
- Only [direct charges](./connect.md#which-account-does-the-payment-belong-to) need this.

## Other keys and options

Options are merged: first the ones in `stripe.client.options`, then the ones of the composable, then the ones of `loadStripe`.

```ts
const { loadStripe } = useClientStripe({ locale: 'de' })

const other = await loadStripe('pk_test_other')
```

With another key or other options, `loadStripe` returns a separate instance. `stripe` and `status` of the component do not change.

If your key comes from an API, load the instance and set it yourself: `stripe.value = await loadStripe(key)`.
