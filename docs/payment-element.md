# Payment Element

The Payment Element is the payment form of Stripe inside of your own page. You build the page around it, and you create the payment (a PaymentIntent) yourself. If a payment page of Stripe is good enough, use [Checkout](./checkout.md): it is less code.

`useStripeElements` mounts the form, waits for everything it needs, and cleans up. There is no component to import. If you want ready-made components, [`@vue-stripe/vue-stripe`](https://www.npmjs.com/package/@vue-stripe/vue-stripe) has them.

You need `@stripe/stripe-js` for this page.

## 1. Create the payment on the server

```ts
// file: server/api/payment.post.ts
import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  // Load your order here. The amount never comes from the browser
  const order = { id: 'order_1', amount: 2500, currency: 'eur' }

  const intent = await useServerStripe(event).paymentIntents.create({
    amount: order.amount,
    currency: order.currency,
    automatic_payment_methods: { enabled: true },
    metadata: { orderId: order.id },
  })
  return { orderId: order.id, clientSecret: intent.client_secret }
})
```

Save the id of the PaymentIntent with your order and use it again when the buyer comes back, otherwise each visit creates a new one.

## 2. Show the form

```vue
<!-- file: app/pages/pay/index.vue -->
<script setup lang="ts">
const payment = shallowRef<{ orderId: string, clientSecret: string | null }>()
const message = ref('')
const paying = ref(false)

const { container, status, error, confirm } = useStripeElements({
  clientSecret: () => payment.value?.clientSecret,
})

onMounted(async () => {
  payment.value = await $fetch('/api/payment', { method: 'POST' })
})

async function pay() {
  message.value = ''
  paying.value = true
  const result = await confirm({ returnUrl: '/pay/done' })
  paying.value = false

  if (result.ok) await navigateTo('/pay/done')
  else message.value = result.error.message
}
</script>

<template>
  <form @submit.prevent="pay">
    <div ref="container" />
    <p v-if="error" role="alert">{{ classifyStripeError(error).message }}</p>
    <p v-if="message" role="alert">{{ message }}</p>
    <button :disabled="status !== 'ready' || paying">Pay €25</button>
  </form>
</template>
```

- `container` is a template ref. Put it on an empty element.
- The form appears when there is a client secret, a container and Stripe.js. The order does not matter.
- When the client secret changes, the old form is removed and a new one is created.
- `status` is `idle`, `loading`, `ready` or `error`. `error` is set when the form cannot be shown, for example because an ad blocker stops Stripe.js. Then offer a button that calls `retry()`.

## 3. Confirm

`confirm()` never throws. Its result is one of these:

| Result | Meaning |
| --- | --- |
| `{ ok: true, intent }` | Stripe accepted the confirmation. `intent.status` can still be `processing` |
| `{ ok: false, error, cause }` | `error.message` is safe to show. `cause` is the original error, for your logs |

| Option | |
| --- | --- |
| `returnUrl` | Required. Some payment methods leave your page, Stripe sends the buyer back to this address. It can be relative |
| `redirect` | `'if_required'` (default) or `'always'` |
| `params` | More data for Stripe, for example billing details that you collect yourself |
| `beforeConfirm` | Runs when the form is valid and before the payment starts. When it throws, nobody pays |

Use `beforeConfirm` to reserve stock or to save the address. Wallets such as Apple Pay only work when `confirm()` runs directly in the click, so do not `await` anything before it:

```ts
await confirm({
  returnUrl: '/pay/done',
  beforeConfirm: () => $fetch('/api/reserve', { method: 'POST' }),
})
```

## 4. The return page

After a redirect, Stripe adds the client secret to the address. Read the status with it:

```vue
<!-- file: app/pages/pay/done.vue -->
<script setup lang="ts">
const { payment_intent_client_secret: secret } = useRoute().query
const { loadStripe } = useClientStripe()
const status = ref<string>()

onMounted(async () => {
  if (typeof secret !== 'string') {
    // The buyer did not leave the page, and `confirm()` has already said that it worked
    status.value = 'succeeded'
    return
  }
  const stripe = await loadStripe()
  const result = await stripe?.retrievePaymentIntent(secret)
  status.value = result?.paymentIntent?.status ?? 'unknown'
})
</script>

<template>
  <p v-if="status === 'succeeded'">Thank you!</p>
  <p v-else-if="status === 'processing'">Your bank is still working on the payment. We will send you an e-mail.</p>
  <p v-else-if="status === 'requires_payment_method'">
    The payment did not work. <NuxtLink to="/pay">Try again</NuxtLink>
  </p>
  <p v-else-if="status">We could not read the status. Please check your e-mails before you pay again.</p>
</template>
```

For a payment on the account of a seller, load Stripe.js for that account: `useClientStripe({ stripeAccount })`.

This page only informs the buyer. **Fulfil the order in a [webhook](./webhooks.md)**, with the event `payment_intent.succeeded`.

## Look and options

```ts
const colorMode = ref<'light' | 'dark'>('light')

useStripeElements({
  clientSecret,
  locale: 'de',
  // Can change at any time, the buyer keeps what is already in the form
  appearance: () => ({ theme: colorMode.value === 'dark' ? 'night' : 'stripe' }),
  // Options of the Payment Element: layout, wallets, defaultValues, …
  elementOptions: { layout: 'accordion' },
  // Options of Elements: fonts, loader, customerSessionClientSecret, …
  elementsOptions: { loader: 'always' },
})
```

`elements` and `element` are returned as well. Use them for events and for everything that this composable does not cover:

```ts
const { element } = useStripeElements({ clientSecret })

watch(element, el => el?.on('change', event => (isComplete.value = event.complete)))
```

## Save a card without a payment

Create a SetupIntent (`stripe.setupIntents.create({ customer })`) instead of a PaymentIntent and pass its client secret. Everything else stays the same.

## On the account of a seller

For a direct charge, the payment and the form need the same account. Pass `stripeAccount` in both places:

```ts
useStripeElements({
  clientSecret: () => payment.value?.clientSecret,
  stripeAccount: () => payment.value?.stripeAccount,
})
```

While `stripeAccount` is empty, nothing loads. The form never falls back to the account of the platform. Change the client secret and the account together, as above. With the old secret on the new account, the form shows `NUXT_STRIPE_C008`. See [Connect](./connect.md).
