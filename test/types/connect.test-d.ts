import type { H3Event } from 'h3'
import { describe, expectTypeOf, it } from 'vitest'
import type { createStripeOnboardingLink, defineStripeAccountSession } from '../../src/runtime/server/legacy/connect'

type SessionOptions = Parameters<typeof defineStripeAccountSession>[0]

describe('Connect helpers', () => {
  it('an account session needs `authorize`, it gets the event of the server', () => {
    expectTypeOf<{ components: Record<string, never> }>().not.toExtend<SessionOptions>()
    expectTypeOf<Parameters<SessionOptions['authorize']>>().toEqualTypeOf<[event: H3Event]>()
    expectTypeOf<ReturnType<SessionOptions['authorize']>>().toEqualTypeOf<string | Promise<string>>()
  })

  it('an onboarding link needs both URLs', () => {
    type LinkOptions = Parameters<typeof createStripeOnboardingLink>[1]
    expectTypeOf<{ account: string, returnUrl: string }>().not.toExtend<LinkOptions>()
    expectTypeOf<{ account: string, returnUrl: string, refreshUrl: string }>().toExtend<LinkOptions>()
  })
})
