# Webhooks

Stripe calls your server when something happens: a payment succeeded, an account changed, a bank debit failed. `defineStripeWebhook` checks that the call really comes from Stripe and runs your handler for the event.

```ts
// file: server/api/webhooks/stripe.post.ts
import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'payment_intent.succeeded': async (event, { stripe }) => {
      const intent = event.data.object
      const customer = typeof intent.customer === 'string' ? await stripe.customers.retrieve(intent.customer) : undefined
      console.log('Paid:', intent.id, intent.amount_received, customer?.id)
    },
    'charge.refunded': (event) => {
      console.log('Refunded:', event.data.object.id)
    },
  },
})
```

The name of the event decides its type. A misspelled name is a type error.

## Set it up

1. Create the route above.
2. Add an endpoint in the Stripe Dashboard (Workbench, Webhooks) with the address of the route. Select only the events that you handle.
3. Copy the signing secret of the endpoint (`whsec_…`) into an environment variable.

| Endpoint for | Environment variable | Name in `secrets` |
| --- | --- | --- |
| Your own account | `NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM` | `platform` |
| Connected accounts | `NUXT_STRIPE_WEBHOOK_SECRETS_CONNECT` | `connect` |

You can leave `secrets` out when only one secret is set. With several, name the ones that this route accepts. One route can accept more than one: `secrets: ['platform', 'connect']`.

A further name needs an entry in the config, otherwise Nuxt does not read its variable:

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@shooteger/nuxt-stripe'],
  stripe: {
    server: {
      webhookSecrets: { billing: '' }, // NUXT_STRIPE_WEBHOOK_SECRETS_BILLING
    },
  },
})
```

### On your machine

The [Stripe CLI](https://docs.stripe.com/stripe-cli) forwards events to your dev server. In development the module prints the command for your routes in the terminal. It looks like this:

```bash
stripe listen --events payment_intent.succeeded --forward-to localhost:3000/api/webhooks/stripe
```

Use the secret that the command prints. Or press Start in the [DevTools panel](./devtools.md#stripe-cli): it runs the command for you, and you do not need the secret.

`--forward-connect-to` forwards the events of connected accounts.

Do not open your dev server to the internet with a tunnel for this, `stripe listen` does not need one. To send events without a Stripe account, see [Testing](./testing.md).

## What the handler gets

The second argument has:

| | |
| --- | --- |
| `stripe` | A client for the account of the event. For your own events it is the same as `platform` |
| `platform` | A client for your own account |
| `account` | The connected account, or `undefined` for your own events |
| `source` | The name of the secret that matched |
| `livemode` | Whether it is a live event |
| `event` | The request event, for your own helpers |

A handler can live in its own file:

```ts
// file: server/utils/on-refund.ts
import type { StripeWebhookHandlers } from '#stripe/server'

export const onRefund: StripeWebhookHandlers['charge.refunded'] = (event, { account }) => {
  console.log('Refunded:', event.data.object.id, account)
}
```

### Check before you fulfil

Metadata is written by the account that owns the payment. On a platform, every seller can put the order id of somebody else into the metadata of a payment. So compare `account`, amount and currency with your own order before you mark it as paid. Compare `account` also when it is `undefined`.

## What Stripe gets as an answer

| Your handler | Status | Stripe |
| --- | --- | --- |
| finished, or there is none for this event | 200 | is done |
| threw an error | 500 | sends the event again later |
| threw `retryLater()` | 409 | sends the event again later |

Stripe repeats for up to three days on live endpoints. The answer never contains your error message, it is in the log of your server.

Use `retryLater()` when nothing is broken and it is only too early, for example because your order is not saved yet. It does not count as an error in your [monitoring](./hooks.md). Throw it: when a handler returns it, the event counts as handled.

```ts
// file: server/api/webhooks/subscriptions.post.ts
import { defineStripeWebhook, retryLater } from '#stripe/server'

const subscriptions = new Map<string, { status: string }>()

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'customer.subscription.updated': (event) => {
      const subscription = subscriptions.get(event.data.object.id)
      if (!subscription) throw retryLater('The subscription is not saved yet')
      subscription.status = event.data.object.status
    },
  },
})
```

Some requests never reach your handler:

| | Status |
| --- | --- |
| The signature is missing, wrong, or older than 5 minutes | 400 |
| The body is larger than 2 MiB | 413 |
| A test event with a live key, or a live event with a test key. Stripe sends test events to live Connect endpoints too | 200, skipped |
| No secret is set for this route. A placeholder such as `''`, `changeme` or `whsec_xxx` does not count | 500 |

On Cloudflare with Nitro 2, and on Nuxt 4 with Nitro 3, the whole body is read before the module sees it. There, only the limit of your host or proxy protects your server from endless bodies, not the 2 MiB.

## Handle each event once

Stripe can deliver an event more than once, and two deliveries can arrive at the same time. With a `store`, your handler runs for one of them:

```ts
export default defineStripeWebhook({
  secrets: ['platform'],
  store: eventStore,
  on: { /* … */ },
})
```

Copy a store for your database:

- [Postgres](./recipes/event-store-postgres.md)
- [Supabase](./recipes/event-store-postgres.md#supabase)
- [Redis](./recipes/event-store-redis.md)

When the store needs the request, pass a function: `store: event => myStore(event)`.

How it works: the store reserves the event for one delivery. A second one gets a 409 and Stripe tries again later. When the handler has finished, the event is marked as done and later deliveries answer 200 without running anything. When the handler throws, the reservation is removed.

Know its limits:

- **It is "at least once", not "exactly once".** When your server dies after the handler's work and before the event is marked as done, the event runs again. Write handlers that can run twice, for example `set status = 'paid'` instead of `add 1 to sales`, or an [idempotency key](https://docs.stripe.com/api/idempotent_requests) for calls to Stripe.
- A reservation ends after 5 minutes in our recipes. A handler must be faster than that. Put slow work into a queue.
- The key contains the name of the secret, so several routes can use one store. Give each route its own secret names, and do not rename a secret while events can still arrive.
- Two endpoints that send the same events to one route run your handler once per endpoint. Select different events for them.

To write your own store, implement the three functions of `StripeEventStore`:

```ts
interface StripeEventStore {
  /** Atomic: only one delivery at a time gets 'run' */
  claim(event: StripeEventClaim): Promise<'run' | 'done' | 'busy'>
  /** Only when `event.token` still owns the claim */
  complete(event: StripeEventClaim): Promise<void>
  release(event: StripeEventClaim, error: unknown): Promise<void>
}
```

A key-value storage without an atomic "set if missing" (such as `useStorage()` of Nitro) is not enough.

## Order of events

Stripe does not promise an order. `charge.refunded` can arrive before `payment_intent.succeeded`. When the order matters, read the current state with `stripe` instead of trusting the event.

## Thin events

Stripe has two event formats. Snapshot events contain the whole object. Thin events only say what changed, and you read the object yourself. Stripe needs a separate endpoint for thin events, but the same route can handle both. The names of thin events start with `v1.` or `v2.`.

```ts
// file: server/api/webhooks/accounts.post.ts
import { defineStripeWebhook, getStripeAccountState } from '#stripe/server'

export default defineStripeWebhook({
  secrets: ['platform'],
  on: {
    'v2.core.account[requirements].updated': async (event, { platform, account }) => {
      if (!account) return
      const current = await platform.v2.core.accounts.retrieve(account, {
        include: ['requirements', 'configuration.merchant', 'configuration.recipient'],
      })
      console.log(account, getStripeAccountState(current).status)
    },
  },
})
```

For a few thin events the account is not known, for example `v2.core.account_link.returned`. Then `account` is `undefined` and reading `stripe` throws `NUXT_STRIPE_E016`, so nothing runs on your own account by accident. Use `platform` for such events and do not take `stripe` from the second argument.

On Cloudflare and other edge runtimes, thin events need `stripe` 22.0.2 or newer.

## Behind `nuxt-security` or `nuxt-csurf`

Both modules can block Stripe. See [Security](./security.md).
