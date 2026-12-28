# Errors

Every message of the module has a code, the reason, and what to do:

```
[@shooteger/nuxt-stripe] NUXT_STRIPE_E001: No secret key is configured. Fix: Set NUXT_STRIPE_SECRET_KEY.
```

## What to tell the visitor

`classifyStripeError` works on the server and in the browser. It takes any error and returns what kind it is and a text that is safe to show.

```ts
// file: server/api/pay-invoice.post.ts
import { classifyStripeError, useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  try {
    const intent = await useServerStripe(event).paymentIntents.create({ amount: 2500, currency: 'eur' })
    return { clientSecret: intent.client_secret }
  }
  catch (cause) {
    const { kind, message, requestId } = classifyStripeError(cause)
    // The message, never the whole error: it can contain the client secret and data of the buyer
    if (kind !== 'customer') console.error('Payment failed:', kind, requestId, cause instanceof Error ? cause.message : cause)
    throw createError({ statusCode: kind === 'customer' ? 402 : 500, statusMessage: 'Payment failed', data: { message } })
  }
})
```

| `kind` | Meaning | What to do |
| --- | --- | --- |
| `customer` | The card was declined, or the form has a mistake. `message` is the text of Stripe for buyers | Show it, let the buyer try again |
| `retry` | Stripe cannot be reached, or there were too many requests | Try again later |
| `account` | The connected account does not exist or you have no access to it | Check the account id |
| `config` | A key is missing, wrong, or may not do this | Check your keys |
| `bug` | Everything else | Look into the log |

For all kinds except `customer`, `message` is a general sentence in English. No text says whether money was taken, because the module cannot know that.

## Codes

`B` codes appear while Nuxt starts or builds, `E` codes on the server, `C` codes in the browser.

| Code | Cause | Fix |
| --- | --- | --- |
| `NUXT_STRIPE_B001` | A secret (sk_, rk_ or whsec_) is in the public config, which is sent to every visitor | Move it to `stripe.server` or NUXT_STRIPE_SECRET_KEY and roll the key. Only the publishable key (pk_) belongs in `stripe.client` |
| `NUXT_STRIPE_B002` | `stripe.server.secretKey` is a publishable key (pk_) or a webhook secret (whsec_), or has quotes or other text around it | Use your secret key (sk_) or a restricted key (rk_), or leave it out and set NUXT_STRIPE_SECRET_KEY |
| `NUXT_STRIPE_B003` | The secret key and the publishable key have different modes, so payments will fail | Use two test keys or two live keys |
| `NUXT_STRIPE_B004` | `stripe.server.options` has values that cannot be passed through the runtime config, they are dropped | Create the client yourself with `new Stripe(key, options)` if you need them |
| `NUXT_STRIPE_B005` | The option name `key` was removed | Rename it to `secretKey` (server, NUXT_STRIPE_SECRET_KEY) or `publishableKey` (client, NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) |
| `NUXT_STRIPE_B006` | `stripe.client.manualClientLoad` is deprecated and will be removed in 5.0 | Use `stripe.client.load: 'manual'` instead of `true`, and remove `false` |
| `NUXT_STRIPE_B007` | `stripe.server.options` must not contain a connected account, every request of the platform would run on it | Use `useServerStripe(event, { stripeAccount })` |
| `NUXT_STRIPE_B008` | An entry of `stripe.server.webhookSecrets` is not valid | Use the signing secret (whsec_) of the endpoint as value, and a name of letters and digits that starts with a lowercase letter |
| `NUXT_STRIPE_B009` | A webhook route is blocked by nuxt-security or nuxt-csurf | Copy the snippet to your nuxt.config, or set `stripe.security: 'auto'` |
| `NUXT_STRIPE_B010` | An installed Stripe package is too old for this module | Update it, or stay on version 3 of this module |
| `NUXT_STRIPE_B011` | `stripe.client.publishableKey` is not a publishable key (pk_), and it is sent to every visitor | Use your publishable key (pk_) without anything around it, or leave it out and set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY |
| `NUXT_STRIPE_B012` | An installed Stripe package is newer than the versions this module is tested with. It can work, nothing is blocked | Test your payments, and look for an update of this module |
| `NUXT_STRIPE_E001` | No secret key is configured | Set NUXT_STRIPE_SECRET_KEY |
| `NUXT_STRIPE_E002` | The configured secret key is a publishable key (pk_) or a webhook secret (whsec_), or has quotes or other text around it | Set NUXT_STRIPE_SECRET_KEY to your secret key (sk_) or a restricted key (rk_), without anything around it |
| `NUXT_STRIPE_E003` | `useServerStripe` was called without the event of the current request | Pass the `event` of your event handler, or use `createServerStripe()` outside of a request |
| `NUXT_STRIPE_E004` | `stripeAccount` was passed, but it is empty or not an account id (acct_) | Load the account id first. Leave the second argument out to use the platform account |
| `NUXT_STRIPE_E005` | A request tried to use another account or another secret key than the one of its client, nothing was sent | Create a client for that account with `useServerStripe(event, { stripeAccount })` |
| `NUXT_STRIPE_E006` | A secret (sk_, rk_ or whsec_) is in the public runtime config, so the server refuses to run | Put your publishable key (pk_) in NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY and the secret key in NUXT_STRIPE_SECRET_KEY, and roll the secret key |
| `NUXT_STRIPE_E007` | The secret key and the publishable key have different modes, so payments will fail | Use two test keys or two live keys |
| `NUXT_STRIPE_E008` | An old environment variable is set, but it is no longer read | Rename it |
| `NUXT_STRIPE_E010` | There is no usable webhook secret for this route | Set NUXT_STRIPE_WEBHOOK_SECRETS_\<NAME>. With more than one secret, name the ones of this route in `secrets` |
| `NUXT_STRIPE_E011` | The webhook signature is missing, wrong or older than 300 seconds | Check the signing secret of the endpoint and the clock of the server, and that nothing reads the body before |
| `NUXT_STRIPE_E012` | The signed webhook body is not a Stripe event | Point only Stripe event destinations to this route |
| `NUXT_STRIPE_E013` | The event and the secret key have different modes, the event is skipped | Nothing to do on a live Connect endpoint, Stripe sends it test events too. Otherwise check NUXT_STRIPE_SECRET_KEY |
| `NUXT_STRIPE_E014` | The event store failed | See the cause below |
| `NUXT_STRIPE_E015` | A webhook handler threw an error | See the cause below |
| `NUXT_STRIPE_E016` | The account of this event is not known, so there is no client for it | Read the account with `event.fetchEvent()`, or use `platform` on purpose |
| `NUXT_STRIPE_E017` | Thin events need stripe 22.0.2 or newer on this runtime | Update stripe |
| `NUXT_STRIPE_E018` | The webhook body is larger than 2 MiB | Point only Stripe to this route |
| `NUXT_STRIPE_E019` | A request pointed to another host than the configured one, nothing was sent | Do not build requests from input. Another host belongs in `stripe.server.options.host` |
| `NUXT_STRIPE_E020` | `returnUrl` or `refreshUrl` is not an absolute https URL, or contains a user name | Pass a fixed absolute URL |
| `NUXT_STRIPE_E021` | `authorize` returned no account id | Return the account of the signed-in user, or throw a 403 |
| `NUXT_STRIPE_E022` | The v2 account was read without the fields that are needed here | Use `stripe.v2.core.accounts.retrieve(id, { include: ['requirements', 'configuration.merchant', 'configuration.recipient'] })`. `event.fetchRelatedObject()` is not enough |
| `NUXT_STRIPE_E023` | Stripe refused to create the account session | See the cause below |
| `NUXT_STRIPE_E024` | `authorize` or `components` threw something that is not an HTTP error | See the cause below. Use `createError` for 401 and 403 |
| `NUXT_STRIPE_E025` | A Stripe client was created while the files of the server were still loading | Call `createServerStripe()` inside of a function, not at the top level of a file |
| `NUXT_STRIPE_E026` | The publishable key of the public runtime config is not a publishable key (pk_). It is sent to every visitor, so the server refuses to run | Set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to your publishable key (pk_), without quotes or other text around it |
| `NUXT_STRIPE_C001` | No publishable key is configured | Set NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY |
| `NUXT_STRIPE_C002` | Stripe.js could not be loaded (offline, ad blocker or Content Security Policy) | Offer `retry()`, and allow https://js.stripe.com in the Content Security Policy |
| `NUXT_STRIPE_C003` | A secret key was passed as publishable key | Use the publishable key (pk_) in the browser and roll the secret key |
| `NUXT_STRIPE_C004` | `stripeAccount` was passed, but it is empty or not an account id (acct_) | Wait until the account id is loaded |
| `NUXT_STRIPE_C005` | @stripe/stripe-js is not installed | Install it |
| `NUXT_STRIPE_C006` | `clientSecret` does not belong to a PaymentIntent (pi_) or a SetupIntent (seti_) | For a Checkout Session (cs_) use `stripe.value.createEmbeddedCheckoutPage({ clientSecret })` or `stripe.value.initCheckoutElementsSdk({ clientSecret })` from `useClientStripe()` |
| `NUXT_STRIPE_C007` | `confirm()` was called before `status` was `ready`, or the form was replaced before the payment started | Disable the button until then, and do not change the client secret or the account in `beforeConfirm` |
| `NUXT_STRIPE_C008` | The Payment Element could not be loaded | See the cause. Often the client secret belongs to another account, or the payment is already completed |
| `NUXT_STRIPE_C009` | `confirm()` was called without a valid `returnUrl`, for example as `@click="confirm"` | Use `confirm({ returnUrl: '/checkout/done' })` |
| `NUXT_STRIPE_C010` | The publishable key is not a publishable key (pk_), Stripe.js is not loaded | Use the publishable key (pk_) of your Stripe account, without anything around it |
