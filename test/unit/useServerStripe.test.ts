import { beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import type { H3Event } from 'h3'
import { useServerStripe as nuxtVariant } from '../../src/runtime/server/services'
import { useServerStripe as nitro2Variant } from '../../src/runtime/server/legacy'

const runtime = vi.hoisted(() => ({
  config: { stripe: { secretKey: 'sk_test_unit', options: {} as Record<string, unknown> } },
  nuxt: vi.fn(),
  nitro2: vi.fn(),
}))

vi.mock('nuxt/server', () => ({
  useRuntimeConfig: (...args: unknown[]) => runtime.nuxt(...args),
  defineEventHandler: vi.fn(),
  getRequestHeader: vi.fn(),
  getRequestURL: vi.fn(),
  isNuxtError: vi.fn(),
  useServerHooks: vi.fn(),
}))
vi.mock('nitropack/runtime', () => ({ useNitroApp: vi.fn(), useRuntimeConfig: (...args: unknown[]) => runtime.nitro2(...args) }))

function fakeEvent(): H3Event {
  return { context: {} } as unknown as H3Event
}

describe.each([
  { variant: 'nuxt/server', useServerStripe: nuxtVariant, readConfig: runtime.nuxt, other: runtime.nitro2 },
  { variant: 'nitropack/runtime', useServerStripe: nitro2Variant, readConfig: runtime.nitro2, other: runtime.nuxt },
])('useServerStripe ($variant)', ({ useServerStripe, readConfig, other }) => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    runtime.config = { stripe: { secretKey: 'sk_test_unit', options: {} } }
    other.mockReset()
    readConfig.mockReset()
    readConfig.mockImplementation(() => runtime.config)
  })

  it('returns a stripe-node instance, configured by its own runtime only', () => {
    expect(useServerStripe(fakeEvent())).toBeInstanceOf(Stripe)
    expect(readConfig).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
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
    expect(readConfig).toHaveBeenCalledTimes(1)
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

    expect(() => useServerStripe(event)).toThrowError(/NUXT_STRIPE_E001/)
    expect(event.context._stripe).toBeUndefined()
  })

  it('names the new variable when only NUXT_STRIPE_KEY is set, without printing it', () => {
    vi.stubEnv('NUXT_STRIPE_KEY', 'sk_live_from_old_env')
    runtime.config.stripe.secretKey = ''

    expect(() => useServerStripe(fakeEvent())).toThrowError(/NUXT_STRIPE_E001.*no longer read: NUXT_STRIPE_KEY/)
    expect(() => useServerStripe(fakeEvent())).not.toThrowError(/sk_live_from_old_env/)
  })

  it.each(['pk_test_wrong_slot', ' pk_live_wrong_slot', 'whsec_wrong_slot'])('rejects a key that cannot authenticate requests (%s), without printing it', (key) => {
    runtime.config.stripe.secretKey = key
    const event = fakeEvent()

    expect(() => useServerStripe(event)).toThrowError(/NUXT_STRIPE_E002/)
    expect(() => useServerStripe(event)).not.toThrowError(/wrong_slot/)
    expect(event.context._stripe).toBeUndefined()
  })

  it.each(['rk_live_restricted', 'sk_org_live_organization', 'mocked-key'])('accepts other kinds of keys (%s)', (key) => {
    runtime.config.stripe.secretKey = key

    expect(useServerStripe(fakeEvent())).toBeInstanceOf(Stripe)
  })

  it.each([
    ['no argument', undefined],
    ['null', null],
    ['an object without context', {}],
    ['a string', 'event'],
  ])('throws an actionable error when called without an H3 event (%s)', (_label, event) => {
    expect(() => useServerStripe(event as unknown as H3Event)).toThrowError(/NUXT_STRIPE_E003/)
  })

  it('throws the secret key error when the module config is missing from the runtime config', () => {
    readConfig.mockImplementation(() => ({}))

    expect(() => useServerStripe(fakeEvent())).toThrowError(/NUXT_STRIPE_E001/)
  })

  it('works without options in the runtime config', () => {
    readConfig.mockImplementation(() => ({ stripe: { secretKey: 'sk_test_unit' } }))

    expect(useServerStripe(fakeEvent())).toBeInstanceOf(Stripe)
  })

  it('does not cache anything when the Stripe constructor rejects the options', () => {
    runtime.config.stripe.options = { notAStripeOption: true }
    const event = fakeEvent()

    expect(() => useServerStripe(event)).toThrowError(/Config object may only contain/)
    expect(event.context._stripe).toBeUndefined()
  })
})

// Nitro 2 applies the env per request (e.g. Cloudflare bindings), so it has to see the event.
// `nuxt/server` has one config for all requests and takes no argument.
describe('runtime config access', () => {
  beforeEach(() => {
    runtime.config = { stripe: { secretKey: 'sk_test_unit', options: {} } }
    runtime.nuxt.mockReset().mockImplementation(() => runtime.config)
    runtime.nitro2.mockReset().mockImplementation(() => runtime.config)
  })

  it('reads the config of the given event on Nitro 2', () => {
    const event = fakeEvent()
    nitro2Variant(event)

    expect(runtime.nitro2).toHaveBeenCalledWith(event)
  })

  it('reads the shared config through nuxt/server', () => {
    nuxtVariant(fakeEvent())

    expect(runtime.nuxt).toHaveBeenCalledWith()
  })
})
