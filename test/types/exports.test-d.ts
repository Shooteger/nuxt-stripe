import { describe, expectTypeOf, it } from 'vitest'
import type Stripe from 'stripe'
import type { Ref } from 'vue'
import type { Stripe as ClientStripe, StripeConstructorOptions } from '@stripe/stripe-js'
// Resolved through package.json "exports" → dist/types.d.mts (the file consumers get)
import type { ServerStripe, Stripe as ReexportedClientStripe, ModuleOptions } from '@shooteger/nuxt-stripe'
import type { ServerStripe as SourceServerStripe } from '../../src/types'
// Value import on purpose: used below to check that ServerStripe has no runtime value
import { ServerStripe as ServerStripeValue } from '@shooteger/nuxt-stripe'
import type { useClientStripe } from '../../src/runtime/composables/useClientStripe'

describe('type exports', () => {
  it('ServerStripe from the built package is the Stripe server class, not any', () => {
    expectTypeOf<ServerStripe>().not.toBeAny()
    expectTypeOf<ServerStripe>().toEqualTypeOf<Stripe>()
  })

  it('ServerStripe from source is the Stripe server class', () => {
    expectTypeOf<SourceServerStripe>().not.toBeAny()
    expectTypeOf<SourceServerStripe>().toEqualTypeOf<Stripe>()
  })

  // v2.2.1 exported `type ServerStripe = Stripe`, which drops the namespace: `ServerStripe.Account` failed with TS2702
  it('ServerStripe keeps the stripe namespace (ServerStripe.Account, ServerStripe.Event, ...)', () => {
    expectTypeOf<ServerStripe.Account>().not.toBeAny()
    expectTypeOf<ServerStripe.Account>().toEqualTypeOf<Stripe.Account>()
    expectTypeOf<ServerStripe.Event>().toEqualTypeOf<Stripe.Event>()
    expectTypeOf<ServerStripe.Charge>().toEqualTypeOf<Stripe.Charge>()
    expectTypeOf<ServerStripe.BalanceTransactionListParams>().toEqualTypeOf<Stripe.BalanceTransactionListParams>()
    expectTypeOf<ServerStripe.PaymentIntentCreateParams>().toEqualTypeOf<Stripe.PaymentIntentCreateParams>()
    expectTypeOf<SourceServerStripe.Account>().toEqualTypeOf<Stripe.Account>()
  })

  it('ServerStripe is type-only (the module entry has no runtime ServerStripe value)', () => {
    // @ts-expect-error -- exported with `export type`, so `new ServerStripe()` can't compile and then fail at runtime
    void ServerStripeValue
  })

  it('re-exports the client Stripe type', () => {
    expectTypeOf<ReexportedClientStripe>().not.toBeAny()
    expectTypeOf<ReexportedClientStripe>().toEqualTypeOf<ClientStripe>()
  })

  it('exposes typed module options', () => {
    expectTypeOf<ModuleOptions>().not.toBeAny()
    expectTypeOf<NonNullable<ModuleOptions['server']>['secretKey']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<NonNullable<ModuleOptions['client']>['options']>().toEqualTypeOf<StripeConstructorOptions | undefined>()
  })
})

describe('composable signatures', () => {
  // useServerStripe needs the h3/Nitro types of a Nuxt app: covered by test/fixtures/basic/server/utils/typed.ts (nuxi typecheck)
  it('useClientStripe exposes typed refs and loadStripe', () => {
    type Result = ReturnType<typeof useClientStripe>
    expectTypeOf<Result['stripe']>().toEqualTypeOf<Ref<ClientStripe | null>>()
    expectTypeOf<Result['isLoading']>().toEqualTypeOf<Readonly<Ref<boolean>>>()
    expectTypeOf<Result['loadStripe']>().toEqualTypeOf<(key?: string, options?: StripeConstructorOptions) => Promise<ClientStripe | null>>()
  })
})
