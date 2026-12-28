import { describe, expectTypeOf, it } from 'vitest'
import type { H3Event } from 'h3'
import type { NuxtRequestEvent } from 'nuxt/schema'
import type Stripe from 'stripe'
import { defineStripeWebhook } from '../../src/runtime/server/legacy'
import type { StripeEventStore, StripeWebhookContext, StripeWebhookHandlers } from '../../src/runtime/server/legacy'
import type * as nuxt from '../../src/runtime/server/services'

declare const store: StripeEventStore

// A handler in its own file
const onPaid: StripeWebhookHandlers['payment_intent.succeeded'] = (event, context) => {
  expectTypeOf(event.data.object).toEqualTypeOf<Stripe.PaymentIntent>()
  expectTypeOf(context.event).toEqualTypeOf<H3Event>()
}

describe('defineStripeWebhook', () => {
  it('types the event of each handler', () => {
    defineStripeWebhook({
      secrets: ['platform', 'connect'],
      on: {
        'payment_intent.succeeded': onPaid,
        'account.updated': async (event, { account, stripe, platform, livemode, source }) => {
          expectTypeOf(event.data.object).toEqualTypeOf<Stripe.Account>()
          expectTypeOf(account).toEqualTypeOf<string | undefined>()
          expectTypeOf(stripe).toEqualTypeOf<Stripe>()
          expectTypeOf(platform).toEqualTypeOf<Stripe>()
          expectTypeOf(livemode).toEqualTypeOf<boolean>()
          expectTypeOf(source).toEqualTypeOf<string>()
        },
        'v2.core.account[requirements].updated': async (event) => {
          expectTypeOf(event).toEqualTypeOf<Stripe.Events.V2CoreAccountIncludingRequirementsUpdatedEventNotification>()
          expectTypeOf(await event.fetchRelatedObject()).toEqualTypeOf<Stripe.V2.Core.Account>()
          // @ts-expect-error a thin event has no data
          void event.data.object
        },
        // @ts-expect-error misspelled
        'payment_intent.succeded': () => {},
      },
    })
  })

  it('takes a store or a function that gets the request event', () => {
    defineStripeWebhook({ store, on: {} })
    defineStripeWebhook({
      store: async (event) => {
        expectTypeOf(event).toEqualTypeOf<H3Event>()
        return store
      },
      on: {},
    })
    // @ts-expect-error not a complete store
    defineStripeWebhook({ store: { claim: async () => true }, on: {} })
    // @ts-expect-error `on` is missing
    defineStripeWebhook({ secrets: ['platform'] })
  })

  it('has the event type of each variant', () => {
    expectTypeOf<StripeWebhookContext['event']>().toEqualTypeOf<H3Event>()
    expectTypeOf<nuxt.StripeWebhookContext['event']>().toEqualTypeOf<NuxtRequestEvent>()
  })
})
