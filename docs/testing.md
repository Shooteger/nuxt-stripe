# Testing

`@shooteger/nuxt-stripe/test-utils` lets you test without a Stripe account and without the network. It works with every test runner. All keys in these examples are made up.

| Function | |
| --- | --- |
| `createStripeMock()` | A local server that answers instead of the Stripe API and records every request |
| `mockStripeEvent(type)` | An event for a webhook test |
| `signStripeEvent(event, secret)` | Signs it like Stripe does |
| `stubStripeJs(page)` | Replaces Stripe.js in a Playwright page |
| `createMemoryStripeEventStore()` | An [event store](./webhooks.md#handle-each-event-once) in memory, for tests and development only |

## A route that calls Stripe

Point the Stripe client to the mock with `mock.options`. Do not only set `NUXT_STRIPE_OPTIONS_HOST`: Nuxt ignores a variable when the option is not in the config, and the requests go to the real Stripe. The example uses [`@nuxt/test-utils`](https://nuxt.com/docs/getting-started/testing) and Vitest.

```ts
// file: test/checkout.test.ts
import { $fetch, setup } from '@nuxt/test-utils/e2e'
import { createStripeMock } from '@shooteger/nuxt-stripe/test-utils'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'

describe('checkout', async () => {
  const mock = await createStripeMock()
  afterAll(() => mock.close())
  beforeEach(() => mock.reset())

  await setup({
    env: { NUXT_STRIPE_SECRET_KEY: 'sk_test_made_up' },
    nuxtConfig: { stripe: { server: { options: mock.options } } },
  })

  it('creates a session', async () => {
    mock.on('POST /v1/checkout/sessions', () => ({
      body: { id: 'cs_test_1', object: 'checkout.session', url: 'https://example.com/pay' },
    }))

    const { url } = await $fetch<{ url: string }>('/api/checkout', { method: 'POST', body: { product: 'poster' } })

    expect(url).toBe('https://example.com/pay')
    expect(mock.calls[0]).toMatchObject({ path: '/v1/checkout/sessions', params: { mode: 'payment' } })
  })
})
```

- `mock.calls` has the method, path, parameters, `account` and `idempotencyKey` of each request. Check `account` to see that a payment runs on the right connected account.
- Without `mock.on()`, a `POST` answers with an id and everything else with 404. `:id` in a path matches one part: `mock.on('GET /v1/customers/:id', …)`.
- Return `{ status: 402, body: { error: { type: 'card_error', message: '…' } } }` to test an error.

## A webhook

```ts
// file: test/webhook.test.ts
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { mockStripeEvent, signStripeEvent } from '@shooteger/nuxt-stripe/test-utils'
import { describe, expect, it } from 'vitest'

const secret = 'whsec_made_up'

describe('webhook', async () => {
  await setup({
    env: {
      NUXT_STRIPE_SECRET_KEY: 'sk_test_made_up',
      NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: secret,
    },
  })

  it('accepts a paid session', async () => {
    const event = mockStripeEvent('checkout.session.completed', {
      object: { payment_status: 'paid', amount_total: 2500, currency: 'eur', metadata: { orderId: 'order_1' } },
    })
    const response = await fetch('/api/webhooks/stripe', { method: 'POST', ...await signStripeEvent(event, secret) })

    expect(response.status).toBe(200)
  })

  it('refuses a wrong signature', async () => {
    const event = mockStripeEvent('checkout.session.completed')
    const response = await fetch('/api/webhooks/stripe', { method: 'POST', ...await signStripeEvent(event, 'whsec_wrong') })

    expect(response.status).toBe(400)
  })
})
```

`mockStripeEvent` creates a small event. Its object has an id and the fields that you pass, not everything that Stripe sends. For an event of a connected account, pass `account: 'acct_1'` and sign it with the secret of that endpoint.

## The payment form in a browser

`stubStripeJs` replaces the script of Stripe, so a test can pay without a real form:

```ts
import { expect, test } from '@playwright/test'
import { stubStripeJs } from '@shooteger/nuxt-stripe/test-utils'

test('shows a declined card and accepts the next one', async ({ page }) => {
  await stubStripeJs(page, {
    confirm: [
      { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } },
      { status: 'succeeded' },
    ],
  })
  await page.goto('/pay')

  await page.getByRole('button', { name: 'Pay' }).click()
  await expect(page.getByRole('alert')).toHaveText('Your card was declined.')

  await page.getByRole('button', { name: 'Pay' }).click()
  await expect(page).toHaveURL(/\/pay\/done/)
})
```

After a redirect, `retrievePaymentIntent()` of the stub reports `succeeded`. `{ fail: true }` blocks the script like an ad blocker does. `{ loadError: { … } }` lets the form report an error. The server still needs `createStripeMock()`. The stub only knows the Payment Element, not the Checkout page inside of your page (`createEmbeddedCheckoutPage`).

The real form is worth a test by hand before a release, with test keys and the [test cards](https://docs.stripe.com/testing) of Stripe.

## Unit tests

In a test that mocks Stripe.js itself, mock `@stripe/stripe-js/pure`. This is the entry that the module loads.
