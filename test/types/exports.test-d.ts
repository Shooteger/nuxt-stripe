import { describe, expectTypeOf, it } from 'vitest'
import type Stripe from 'stripe'
import type { Ref } from 'vue'
import type { Appearance, Stripe as ClientStripe, StripeConstructorOptions, StripeError } from '@stripe/stripe-js'
// Resolved through package.json "exports" → dist/types.d.mts (the file consumers get)
import type {
  Appearance as ReexportedAppearance,
  ModuleOptions,
  NuxtStripeError,
  ServerStripe,
  Stripe as ReexportedClientStripe,
  StripeError as ReexportedStripeError,
  StripeErrorCode,
  UseClientStripeReturn,
  UseStripeElementsOptions,
} from '@shooteger/nuxt-stripe'
import type { ServerStripe as SourceServerStripe } from '../../src/types'
// Value import on purpose: used below to check that these have no runtime value
import { NuxtStripeError as NuxtStripeErrorValue, ServerStripe as ServerStripeValue } from '@shooteger/nuxt-stripe'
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

  it('re-exports the client types for the appearance and for errors of a payment', () => {
    expectTypeOf<ReexportedAppearance>().not.toBeAny()
    expectTypeOf<ReexportedAppearance>().toEqualTypeOf<Appearance>()
    expectTypeOf<ReexportedAppearance>().toExtend<UseStripeElementsOptions['appearance']>()
    expectTypeOf<ReexportedStripeError>().not.toBeAny()
    expectTypeOf<ReexportedStripeError>().toEqualTypeOf<StripeError>()
  })

  it('exports the type of `error` of the composables', () => {
    expectTypeOf<NuxtStripeError>().not.toBeAny()
    expectTypeOf<UseClientStripeReturn['error']['value']>().toEqualTypeOf<NuxtStripeError | null>()
    expectTypeOf<NuxtStripeError['cause']>().toEqualTypeOf<unknown>()
    expectTypeOf<StripeErrorCode>().not.toBeAny()
    expectTypeOf<NuxtStripeError['code']>().toEqualTypeOf<StripeErrorCode>()
    expectTypeOf<'NUXT_STRIPE_C002'>().toExtend<StripeErrorCode>()
    expectTypeOf<'NUXT_STRIPE_X999'>().not.toExtend<StripeErrorCode>()
  })

  it('NuxtStripeError is type-only', () => {
    // @ts-expect-error -- `instanceof NuxtStripeError` must not compile, the entry has no such value
    void NuxtStripeErrorValue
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
