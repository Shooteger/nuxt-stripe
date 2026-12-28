import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({ config: {} as Record<string, unknown>, stripeImported: false }))

vi.mock('stripe', () => {
  runtime.stripeImported = true
  return { default: vi.fn() }
})
vi.mock('nuxt/server', () => ({ useRuntimeConfig: () => runtime.config }))
// With an event, Nitro 2 returns the config of that request
vi.mock('nitropack/runtime', () => ({
  defineNitroPlugin: (plugin: unknown) => plugin,
  useRuntimeConfig: (event?: { config: unknown }) => event ? event.config : runtime.config,
}))

const variants = {
  'nuxt/server': () => import('../../src/runtime/server/services/publishableKeyGuard'),
  'nitropack/runtime': () => import('../../src/runtime/server/legacy/publishableKeyGuard'),
}

describe.each(Object.entries(variants))('publishable key guard (%s)', (_variant, load) => {
  // What Nitro and the renderer do: call the plugin with the app
  async function startServer() {
    const { default: plugin } = await load()
    return (plugin as unknown as (app: object) => void)({ hooks: { hook: vi.fn() } })
  }

  const warn = vi.spyOn(console, 'warn')
  const error = vi.spyOn(console, 'error')

  beforeEach(() => {
    Reflect.deleteProperty(globalThis, Symbol.for('@shooteger/nuxt-stripe:warned'))
    vi.stubEnv('NUXT_STRIPE_KEY', undefined)
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', undefined)
    vi.stubEnv('NUXT_PUBLIC_STRIPE_KEY', undefined)
    vi.stubEnv('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', undefined)
    runtime.config = {}
    warn.mockReset()
    error.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(['sk_live_swapped', 'sk_test_swapped', 'rk_live_swapped', 'sk_org_live_swapped', ' sk_live_padded', '\tsk_live_padded\n', 'whsec_swapped', '"sk_live_quoted"', '\'rk_test_quoted\'', 'Bearer sk_live_pasted', 'NUXT_STRIPE_SECRET_KEY=sk_live_pasted'])('stops the server when NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key (%s)', async (key) => {
    runtime.config = { public: { stripe: { publishableKey: key } } }

    await expect(startServer()).rejects.toThrowError(/NUXT_STRIPE_E006.*\(found: NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY\)/)
  })

  it.each([
    ['key', { key: 'sk_live_legacy' }],
    ['secretKey', { publishableKey: 'pk_live_fine', secretKey: 'sk_live_wrong_place' }],
    ['options.apiKey', { publishableKey: 'pk_live_fine', options: { apiKey: 'rk_live_nested' } }],
    ['accounts.1.key', { accounts: [{ key: 'pk_live_fine' }, { key: 'sk_live_in_list' }] }],
    ['options.<property name>', { publishableKey: 'pk_live_fine', options: { sk_live_as_name: true } }],
  ])('stops the server when a secret key is in another public field (%s)', async (path, stripe) => {
    runtime.config = { public: { stripe } }

    await expect(startServer()).rejects.toThrowError(`(found: runtimeConfig.public.stripe.${path})`)
  })

  // E.g. an own field of the app, filled by NUXT_PUBLIC_STRIPE_KEY
  it.each([
    ['stripeKey', { stripeKey: 'sk_live_own' }],
    ['shop.keys.0', { shop: { keys: ['"rk_live_own"'] }, stripe: { publishableKey: 'pk_live_fine' } }],
  ])('stops the server when a secret key is anywhere else in the public config (%s)', async (path, config) => {
    runtime.config = { public: config }

    await expect(startServer()).rejects.toThrowError(`(found: runtimeConfig.public.${path})`)
  })

  it.each([' pk_live_PADDED', 'pk_live_PADDED\n', '"pk_live_QUOTED"', 'pk_', 'postgres://shop:PASSWORD@db.example/shop', 123, true, ['pk_live_LIST']])('stops the server when the publishable key is anything else than a publishable key (%j)', async (key) => {
    runtime.config = { public: { stripe: { publishableKey: key } } }
    const failure = await startServer().then(() => undefined, (e: Error) => e)

    expect(failure?.message).toContain('NUXT_STRIPE_E026')
    expect(failure?.message).not.toMatch(/PADDED|QUOTED|PASSWORD|LIST/)
  })

  it.each(['', undefined, null])('starts without a publishable key (%j)', async (key) => {
    runtime.config = { public: { stripe: { publishableKey: key } } }

    await expect(startServer()).resolves.toBeUndefined()
  })

  // The Stripe SDK would be loaded on every cold start, also for pages that never use it
  it('does not import the Stripe SDK', async () => {
    await startServer()

    expect(runtime.stripeImported).toBe(false)
  })

  it('does not print the key in the error', async () => {
    runtime.config = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

    await expect(startServer()).rejects.not.toThrowError(/sk_live_swapped/)
  })

  // As a renderer plugin it may run again after a failed attempt: it must not let the second one pass
  it('keeps throwing on every call', async () => {
    runtime.config = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

    await expect(startServer()).rejects.toThrowError(/NUXT_STRIPE_E006/)
    await expect(startServer()).rejects.toThrowError(/NUXT_STRIPE_E006/)
  })

  it('still checks for a secret key after it has logged a warning', async () => {
    runtime.config = { stripe: { secretKey: 'sk_test_a' }, public: { stripe: { publishableKey: 'pk_live_b' } } }
    await startServer()
    runtime.config = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

    await expect(startServer()).rejects.toThrowError(/NUXT_STRIPE_E006/)
  })

  it.each([
    ['a publishable key', { public: { stripe: { publishableKey: 'pk_live_fine' } } }],
    ['the full default config', { public: { stripe: { publishableKey: 'pk_live_fine', load: 'mounted', options: { locale: 'sk', betas: ['a'], stripeAccount: 'acct_1' } } } }],
    ['Slovak locales and tax IDs', { public: { stripe: { publishableKey: 'pk_live_fine', options: { locale: 'sk_SK' }, taxIdTypes: ['at_vat', 'sk_vat'] } } }],
    ['two keys of the same mode', { stripe: { secretKey: 'rk_test_a' }, public: { stripe: { publishableKey: 'pk_test_b' } } }],
    ['an organization key of the same mode', { stripe: { secretKey: 'sk_org_live_a' }, public: { stripe: { publishableKey: 'pk_live_b' } } }],
    ['keys without a known mode', { stripe: { secretKey: 'mocked' }, public: { stripe: { publishableKey: 'pk_live_b' } } }],
    ['public values that only look like a secret key', { public: { locales: ['sk_SK', 'de-SK'], task: 'desk_live_x', prefix: 'sk_', docs: 'sk_test_...', url: 'https://example.com/?task_test_1' } }],
    ['an empty key', { public: { stripe: { publishableKey: '' } } }],
    ['no stripe config', { public: {} }],
    ['no public config', {}],
  ])('lets the server start silently with %s', async (_label, config) => {
    runtime.config = config

    await expect(startServer()).resolves.toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it.each([
    ['sk_test_AAAA', 'pk_live_BBBB', 'secret key: test', 'publishable key: live'],
    ['rk_live_AAAA', 'pk_test_BBBB', 'secret key: live', 'publishable key: test'],
    ['sk_org_live_AAAA', 'pk_test_BBBB', 'secret key: live', 'publishable key: test'],
  ])('warns once about mixed test and live keys (%s, %s)', async (secretKey, publishableKey, ...parts) => {
    runtime.config = { stripe: { secretKey }, public: { stripe: { publishableKey } } }
    await startServer()
    await startServer()

    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0]![0])
    for (const part of ['NUXT_STRIPE_E007', ...parts]) expect(message).toContain(part)
    expect(message).not.toMatch(/AAAA|BBBB/)
  })

  it('logs a publishable key in the secret slot but keeps the server up', async () => {
    runtime.config = { stripe: { secretKey: 'pk_live_AAAA' }, public: { stripe: { publishableKey: 'pk_live_AAAA' } } }

    await expect(startServer()).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0]![0])).toContain('NUXT_STRIPE_E002')
    expect(String(error.mock.calls[0]![0])).not.toContain('AAAA')
  })

  // `docker run --env-file` keeps them. The mode of such a key is not known
  it('logs that the secret key has quotes around it', async () => {
    runtime.config = { stripe: { secretKey: '\'sk_live_AAAA\'' } }
    await startServer()

    expect(String(error.mock.calls[0]![0])).toMatch(/NUXT_STRIPE_E002.*quotes/)
  })

  it('names the new variable for each old one that is still set', async () => {
    vi.stubEnv('NUXT_STRIPE_KEY', 'sk_live_AAAA')
    vi.stubEnv('NUXT_PUBLIC_STRIPE_KEY', 'pk_live_BBBB')
    await startServer()

    const messages = warn.mock.calls.map(call => String(call[0]))
    expect(messages).toEqual([
      expect.stringContaining('(NUXT_STRIPE_KEY: now NUXT_STRIPE_SECRET_KEY)'),
      expect.stringContaining('(NUXT_PUBLIC_STRIPE_KEY: now NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)'),
    ])
    expect(messages.join()).not.toMatch(/AAAA|BBBB/)
  })

  // It can belong to the app: NUXT_STRIPE_KEY also fills `runtimeConfig.stripeKey`
  it('stays quiet about an old variable when the key is configured', async () => {
    vi.stubEnv('NUXT_STRIPE_KEY', 'sk_live_AAAA')
    vi.stubEnv('NUXT_PUBLIC_STRIPE_KEY', 'pk_live_BBBB')
    runtime.config = { stripe: { secretKey: 'sk_live_AAAA' }, public: { stripe: { publishableKey: 'pk_live_BBBB' } } }
    await startServer()

    expect(warn).not.toHaveBeenCalled()
  })
})

// Cloudflare Workers have no environment at startup, and a server plugin can load it later
describe('publishable key guard (nitropack/runtime), per request', () => {
  it('blocks the page when the environment brings a secret key after the start', async () => {
    runtime.config = { public: { stripe: { publishableKey: '' } } }
    const hook = vi.fn()
    const { default: plugin } = await variants['nitropack/runtime']()
    ;(plugin as unknown as (app: object) => void)({ hooks: { hook } })

    expect(hook).toHaveBeenCalledExactlyOnceWith('render:before', expect.any(Function))
    const render = (publishableKey: string) => hook.mock.calls[0]![1]({ event: { config: { public: { stripe: { publishableKey } } } } })
    expect(() => render('pk_live_fine')).not.toThrow()
    expect(() => render('sk_live_swapped')).toThrowError(/NUXT_STRIPE_E006.*NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY/)
    expect(() => render('sk_live_swapped')).toThrowError(/NUXT_STRIPE_E006/)
  })
})
