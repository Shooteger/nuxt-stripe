import { beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import type { H3Event } from 'h3'
import { useServerStripe } from '../../src/runtime/server/services/useServerStripe'

const runtime = vi.hoisted(() => ({
  config: { stripe: { secretKey: 'sk_test_unit', options: {} as Record<string, unknown> } },
  useRuntimeConfig: vi.fn(),
}))

vi.mock('nitropack/runtime', () => ({
  useRuntimeConfig: (...args: unknown[]) => runtime.useRuntimeConfig(...args),
}))

function fakeEvent(): H3Event {
  return { context: {} } as unknown as H3Event
}

describe('useServerStripe', () => {
  beforeEach(() => {
    runtime.config = { stripe: { secretKey: 'sk_test_unit', options: {} } }
    runtime.useRuntimeConfig.mockReset()
    runtime.useRuntimeConfig.mockImplementation(() => runtime.config)
  })

  it('returns a stripe-node instance', () => {
    expect(useServerStripe(fakeEvent())).toBeInstanceOf(Stripe)
  })

  it('reads the runtime config of the given event (env overrides per request)', () => {
    const event = fakeEvent()
    useServerStripe(event)

    expect(runtime.useRuntimeConfig).toHaveBeenCalledWith(event)
  })

  it('passes the configured options to the Stripe constructor', () => {
    runtime.config.stripe.options = { maxNetworkRetries: 4, apiVersion: '2025-01-27.acacia' }
    const stripe = useServerStripe(fakeEvent())

    expect(stripe.getMaxNetworkRetries()).toBe(4)
    expect(stripe.getApiField('version')).toBe('2025-01-27.acacia')
  })

  it('caches one instance per event and stores it on event.context._stripe', () => {
    const event = fakeEvent()
    const first = useServerStripe(event)

    expect(useServerStripe(event)).toBe(first)
    expect(event.context._stripe).toBe(first)
    expect(runtime.useRuntimeConfig).toHaveBeenCalledTimes(1)
  })

  it('creates a separate instance for each request', () => {
    expect(useServerStripe(fakeEvent())).not.toBe(useServerStripe(fakeEvent()))
  })

  it.each([
    ['empty string', ''],
    ['undefined', undefined],
  ])('throws an actionable error when the secret key is missing (%s)', (_label, secretKey) => {
    runtime.config.stripe.secretKey = secretKey as string
    const event = fakeEvent()

    expect(() => useServerStripe(event)).toThrowError(/NUXT_STRIPE_SECRET_KEY/)
    expect(event.context._stripe).toBeUndefined()
  })

  it.each([
    ['no argument', undefined],
    ['null', null],
    ['an object without context', {}],
    ['a string', 'event'],
  ])('throws an actionable error when called without an H3 event (%s)', (_label, event) => {
    expect(() => useServerStripe(event as unknown as H3Event)).toThrowError(/needs the H3 event/)
  })

  it('throws the secret key error when the module config is missing from the runtime config', () => {
    runtime.useRuntimeConfig.mockImplementation(() => ({}))

    expect(() => useServerStripe(fakeEvent())).toThrowError(/NUXT_STRIPE_SECRET_KEY/)
  })

  it('works without options in the runtime config', () => {
    runtime.useRuntimeConfig.mockImplementation(() => ({ stripe: { secretKey: 'sk_test_unit' } }))

    expect(useServerStripe(fakeEvent())).toBeInstanceOf(Stripe)
  })

  it('does not cache anything when the Stripe constructor rejects the options', () => {
    runtime.config.stripe.options = { notAStripeOption: true }
    const event = fakeEvent()

    expect(() => useServerStripe(event)).toThrowError(/Config object may only contain/)
    expect(event.context._stripe).toBeUndefined()
  })
})
