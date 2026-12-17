import { beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({ config: {} as Record<string, unknown> }))

vi.mock('nitropack/runtime', () => ({
  defineNitroPlugin: (plugin: unknown) => plugin,
  useRuntimeConfig: () => runtime.config,
}))

// What Nitro does at startup: call the plugin with the app
async function startServer() {
  const { default: plugin } = await import('../../src/runtime/server/plugins/publishableKeyGuard')
  return (plugin as unknown as (nitroApp: object) => void)({})
}

describe('publishable key guard (Nitro plugin)', () => {
  beforeEach(() => {
    runtime.config = {}
  })

  it.each(['sk_live_swapped', 'sk_test_swapped', 'rk_live_swapped'])('stops the server when NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key (%s)', async (key) => {
    runtime.config = { public: { stripe: { publishableKey: key } } }

    await expect(startServer()).rejects.toThrowError(/NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key/)
  })

  it('does not print the key in the error', async () => {
    runtime.config = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

    await expect(startServer()).rejects.not.toThrowError(/sk_live_swapped/)
  })

  it.each([
    ['a publishable key', { public: { stripe: { publishableKey: 'pk_live_fine' } } }],
    ['an empty key', { public: { stripe: { publishableKey: '' } } }],
    ['no stripe config', { public: {} }],
    ['no public config', {}],
  ])('lets the server start with %s', async (_label, config) => {
    runtime.config = config

    await expect(startServer()).resolves.toBeUndefined()
  })
})
