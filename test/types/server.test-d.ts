import { describe, expectTypeOf, it } from 'vitest'
import type Stripe from 'stripe'
import * as nitro2 from '../../src/runtime/server/legacy'
import type * as nuxt from '../../src/runtime/server/services'

const { useServerStripe, createServerStripe } = nitro2
const event = { context: {} }

describe('server clients', () => {
  it('have the same signature in both variants', () => {
    expectTypeOf<typeof nuxt.useServerStripe>().toEqualTypeOf<typeof useServerStripe>()
    expectTypeOf<typeof nuxt.createServerStripe>().toEqualTypeOf<typeof createServerStripe>()
    expectTypeOf(useServerStripe(event)).toEqualTypeOf<Stripe>()
    expectTypeOf(createServerStripe({ stripeAccount: 'acct_1' })).toEqualTypeOf<Stripe>()
  })

  it('do not accept an account that can be missing', () => {
    const maybe = undefined as string | undefined

    // @ts-expect-error the account can be undefined
    useServerStripe(event, { stripeAccount: maybe })
    // @ts-expect-error the account is undefined
    useServerStripe(event, { stripeAccount: undefined })
    // @ts-expect-error the account is null
    useServerStripe(event, { stripeAccount: null })
    // @ts-expect-error no account
    useServerStripe(event, {})
    // @ts-expect-error not the same as no argument
    useServerStripe(event, undefined)
    // @ts-expect-error the account can be undefined
    createServerStripe({ stripeAccount: maybe })
    // @ts-expect-error not the same as no argument
    createServerStripe(undefined)
    // @ts-expect-error the event is missing
    useServerStripe()
  })
})
