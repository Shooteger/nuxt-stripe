# Own Stripe keys per tenant

Use this only when each tenant of your app has a Stripe account of its own and gives you a key for it. For a platform or a marketplace, [Connect](../connect.md) is the better way: you store no keys of other people.

`useServerStripe()` always uses the key of your config. For the key of a tenant, create the client yourself.

## The client

```ts
// file: server/utils/tenants.ts
import Stripe from 'stripe'

interface Tenant {
  secretKey: string
  webhookSecret: string
}

/** Replace this with your database. Store both values encrypted */
export async function getTenant(id: string | undefined): Promise<Tenant> {
  const tenants = new Map<string, Tenant>()
  const tenant = id ? tenants.get(id) : undefined
  if (!tenant) throw createError({ statusCode: 404 })
  return tenant
}

export function tenantStripe(tenant: Tenant): Stripe {
  if (!tenant.secretKey) throw new Error('This tenant has no Stripe key')
  return new Stripe(tenant.secretKey)
}
```

- Ask for a restricted key (`rk_…`) that can only do what your app needs.
- Never send the key or the client to the browser, and do not log them.
- Take the tenant from the signed-in user or from the page that is paid for. Then load prices and orders of this tenant only.

This client has no checks of the module, sends nothing to the [hooks](../hooks.md) and does not appear in the DevTools.

## Webhooks

`defineStripeWebhook` only knows the secrets of your config. Check the signature with the secret of the tenant instead. Each tenant adds an endpoint with its own address, for example `/api/webhooks/tenants/shop-1`:

```ts
// file: server/api/webhooks/tenants/[tenant].post.ts
import type Stripe from 'stripe'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'tenant')
  const tenant = await getTenant(id)
  const body = await readRawBody(event)
  const signature = getHeader(event, 'stripe-signature')
  if (!body || !signature || !tenant.webhookSecret) throw createError({ statusCode: 400 })

  let stripeEvent: Stripe.Event
  try {
    stripeEvent = await tenantStripe(tenant).webhooks.constructEventAsync(body, signature, tenant.webhookSecret)
  }
  catch {
    throw createError({ statusCode: 400, statusMessage: 'Wrong signature' })
  }

  if (stripeEvent.type === 'checkout.session.completed') {
    // Only look for orders of this tenant
    console.log('Paid:', id, stripeEvent.data.object.id)
  }
  return { received: true }
})
```

On Nuxt 5, read the body with `await event.req.text()` and the header with `event.req.headers.get('stripe-signature')`.

With `nuxt-security` or `nuxt-csurf`, add the [rules for this route](../security.md#nuxt-security-and-nuxt-csurf) yourself. The module only finds routes that use `defineStripeWebhook()`.

## In the browser

A redirect to [Checkout](../checkout.md) needs no key in the browser. For Stripe.js, send the publishable key (`pk_…`) of the tenant to the page and pass it to `loadStripe(key)`, see [Other keys and options](../client.md#other-keys-and-options).
