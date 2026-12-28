import { randomUUID } from 'node:crypto'
import { addDevServerHandler, addPlugin, createResolver, defineNuxtModule } from '@nuxt/kit'
import { createError, createRouter, defineEventHandler, getRequestURL, readBody, sendRedirect } from 'h3'
import type { H3Event } from 'h3'
import { createStripeMock, mockStripeEvent, signStripeEvent } from '../../../src/test-utils'
import type { StripeWebhookEventType } from '../../../src/types'

// Takes the place of Stripe in development: the API (port 12111), the hosted pages, the webhooks and
// Stripe.js. It only knows what this playground needs, your app has nothing like it.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StripeObject = Record<string, any> & { id: string }

const PATH = '/__fake-stripe'

const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`

const REQUIREMENTS = {
  rejected: { currently_due: [], disabled_reason: 'rejected.fraud' },
  restricted: { currently_due: ['business_profile.url', 'external_account'], disabled_reason: 'requirements.past_due' },
  pending: { currently_due: [], disabled_reason: 'requirements.pending_verification' },
  verified: { currently_due: [], disabled_reason: null },
}

function accountObject(accountId: string, status: keyof typeof REQUIREMENTS): StripeObject {
  const enabled = status === 'verified'
  const capability = enabled ? 'active' : 'inactive'
  return {
    id: accountId,
    object: 'account',
    charges_enabled: enabled,
    payouts_enabled: enabled,
    capabilities: { card_payments: capability, transfers: capability },
    requirements: { past_due: [], current_deadline: null, ...REQUIREMENTS[status] },
  }
}

function page(title: string, buttons: Record<string, string>): string {
  return `<!doctype html><html style="color-scheme:light dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Fake Stripe</title>
<style>body{font-family:system-ui;max-width:30rem;margin:4rem auto;padding:0 1rem}button{font:inherit;padding:.4rem .9rem}</style>
<p>Fake Stripe, only on this machine</p><h1>${title}</h1>
<form method="post">${Object.entries(buttons).map(([value, label]) => `<p><button name="action" value="${value}">${label}</button></p>`).join('')}</form>`
}

export default defineNuxtModule({
  meta: { name: 'fake-stripe' },
  async setup(_options, nuxt) {
    if (!nuxt.options.dev) return

    const objects = new Map<string, StripeObject>()
    const save = (object: StripeObject) => {
      objects.set(object.id, object)
      return { body: object }
    }
    const find = (event: H3Event) => {
      const object = objects.get(event.context.params?.id ?? '')
      if (!object) throw createError({ statusCode: 404, statusMessage: 'Fake Stripe does not know this object, start again' })
      return object
    }

    const mock = await createStripeMock({ port: 12111 })
    nuxt.hook('close', () => mock.close())

    mock.on('POST /v1/checkout/sessions', ({ params }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { line_items, metadata, success_url, cancel_url } = params as any
      const sessionId = id('cs_test')
      return save({
        id: sessionId,
        object: 'checkout.session',
        url: `${new URL(success_url).origin}${PATH}/checkout/${sessionId}`,
        amount_total: Number(line_items[0].price_data.unit_amount),
        currency: line_items[0].price_data.currency,
        payment_status: 'unpaid',
        metadata,
        success_url,
        cancel_url,
      })
    })

    mock.on('POST /v1/payment_intents', ({ params, account }) => {
      const intentId = id('pi')
      return save({
        id: intentId,
        object: 'payment_intent',
        client_secret: `${intentId}_secret_playground`,
        amount: Number(params.amount),
        amount_received: 0,
        currency: params.currency,
        metadata: params.metadata,
        status: 'requires_payment_method',
        account,
      })
    })

    // For the tab Connect of the DevTools: one account in each state
    for (const status of ['verified', 'restricted', 'pending', 'rejected'] as const) save(accountObject(`acct_playground_${status}`, status))
    Object.assign(objects.get('acct_playground_restricted')!.requirements, { current_deadline: Math.floor(Date.now() / 1000) + 14 * 86_400 })

    mock.on('GET /v1/accounts', () => ({ body: { object: 'list', has_more: false, data: [...objects.values()].filter(({ object }) => object === 'account') } }))
    mock.on('GET /v1/accounts/:id', ({ path }) => {
      const account = objects.get(path.split('/').at(-1)!)
      return account ? { body: account } : { status: 404, body: { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'Fake Stripe does not know this account' } } }
    })
    // An account of the v2 API. Its list has no states
    const v2Account = {
      id: 'acct_playground_v2',
      object: 'v2.core.account',
      requirements: { entries: [{ awaiting_action_from: 'user', description: 'identity.business_details.address', minimum_deadline: { status: 'currently_due' } }], summary: { minimum_deadline: { status: 'currently_due', time: null } } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: 'restricted' }, payouts: { status: 'restricted' } } } } },
    }
    mock.on('GET /v2/core/accounts', () => ({ body: { data: [{ id: v2Account.id, object: v2Account.object }], next_page_url: null, previous_page_url: null } }))
    mock.on('GET /v2/core/accounts/:id', () => ({ body: v2Account }))
    mock.on('POST /v1/accounts', () => save(accountObject(id('acct'), 'restricted')))

    mock.on('POST /v1/account_links', ({ params }) => {
      const link = { ...params, id: id('link') } as StripeObject
      objects.set(link.id, link)
      return {
        body: {
          object: 'account_link',
          url: `${new URL(link.return_url).origin}${PATH}/onboarding/${link.id}`,
          expires_at: Math.floor(Date.now() / 1000) + 300,
        },
      }
    })

    async function deliver(event: H3Event, payload: object, secret: string): Promise<void> {
      await fetch(new URL('/api/webhooks/stripe', getRequestURL(event)), { method: 'POST', ...await signStripeEvent(payload, secret) })
    }

    // Stripe sends the event on its own, so the buyer is often back before it arrives
    function send(event: H3Event, type: StripeWebhookEventType, object: StripeObject, account?: string): void {
      const source = account ? 'connect' : 'platform'
      setTimeout(() => {
        deliver(event, mockStripeEvent(type, { account, object }), `whsec_playground_${source}`).catch(console.error)
      }, 1500)
    }

    const router = createRouter()

    router.get('/checkout/:id', defineEventHandler((event) => {
      const { amount_total } = find(event)
      return page(`Pay €${(amount_total / 100).toFixed(2)}`, { pay: 'Pay', cancel: 'Cancel' })
    }))

    router.post('/checkout/:id', defineEventHandler(async (event) => {
      const session = find(event)
      const { action } = await readBody(event)
      if (action !== 'pay') return sendRedirect(event, session.cancel_url, 303)

      session.payment_status = 'paid'
      send(event, 'checkout.session.completed', session)
      return sendRedirect(event, session.success_url, 303)
    }))

    router.get('/onboarding/:id', defineEventHandler((event) => {
      find(event)
      return page('Tell us about your business', {
        verified: 'Finish',
        pending: 'Finish, and let Stripe check the documents',
        restricted: 'Leave without finishing',
        expired: 'Open this link after it has expired',
      })
    }))

    router.post('/onboarding/:id', defineEventHandler(async (event) => {
      const link = find(event)
      const { action } = await readBody(event)
      objects.delete(link.id)
      if (action === 'expired') return sendRedirect(event, link.refresh_url, 303)

      const account = accountObject(link.account, action)
      objects.set(account.id, account)
      send(event, 'account.updated', account, account.id)
      return sendRedirect(event, link.return_url, 303)
    }))

    // Called by the fake Stripe.js
    router.get('/payment/:id', defineEventHandler(find))
    router.post('/payment/:id', defineEventHandler(async (event) => {
      const { account, ...intent } = find(event)
      const { card } = await readBody(event)
      if (card === 'declined') {
        return { error: { type: 'card_error', code: 'card_declined', decline_code: 'generic_decline', message: 'Your card was declined.' } }
      }
      Object.assign(intent, { status: 'succeeded', amount_received: intent.amount })
      objects.set(intent.id, { ...intent, account } as StripeObject)
      send(event, 'payment_intent.succeeded', intent as StripeObject, account)
      return { paymentIntent: intent }
    }))

    // Called by pages/webhooks.vue
    router.post('/events', defineEventHandler(async (event) => {
      const { type, how } = await readBody(event)
      const isConnect = type === 'account.updated'
      const account = isConnect ? [...objects.keys()].find(key => /^acct_(?!playground_)/.test(key)) ?? 'acct_playground' : undefined
      const payload = mockStripeEvent(type, {
        account,
        object: account ? objects.get(account) ?? accountObject(account, 'restricted') : { metadata: {} },
      })
      const secret = how === 'forged' ? 'whsec_wrong' : `whsec_playground_${isConnect ? 'connect' : 'platform'}`
      await deliver(event, payload, secret)
      if (how === 'twice') await deliver(event, payload, secret)
      return { sent: payload.id }
    }))

    addDevServerHandler({ route: PATH, handler: router.handler })
    addPlugin({ src: createResolver(import.meta.url).resolve('./runtime/stripe-js.client'), mode: 'client' })
  },
})
