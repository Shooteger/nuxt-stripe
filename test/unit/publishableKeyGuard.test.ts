import { beforeEach, describe, expect, it, vi } from 'vitest'

// `config` is what the server knows when it starts, `requestConfig` what it knows during a request
const runtime = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  requestConfig: undefined as Record<string, unknown> | undefined,
}))

vi.mock('nitropack/runtime', () => ({
  defineNitroPlugin: (plugin: unknown) => plugin,
  useRuntimeConfig: (event?: unknown) => (event && runtime.requestConfig) || runtime.config,
}))

type RenderHook = (context: { event: object }) => void

// What Nitro does at startup: call the plugin with the app. Returns what Nitro calls before it
// renders a page
async function startServer() {
  const hooks = new Map<string, RenderHook>()
  const nitroApp = { hooks: { hook: (name: string, fn: RenderHook) => hooks.set(name, fn) } }
  const { default: plugin } = await import('../../src/runtime/server/plugins/publishableKeyGuard')
  ;(plugin as unknown as (nitroApp: object) => void)(nitroApp)

  const renderPage = hooks.get('render:before')
  if (hooks.size !== 1 || !renderPage) throw new Error('The guard must register exactly one hook, render:before')
  return { renderPage: () => renderPage({ event: {} }) }
}

describe('publishable key guard (Nitro plugin)', () => {
  beforeEach(() => {
    runtime.config = {}
    runtime.requestConfig = undefined
  })

  it.each(['sk_live_swapped', 'sk_test_swapped', 'rk_live_swapped', ' sk_live_padded', '\tsk_live_padded\n', 'whsec_swapped', '\'sk_live_quoted\'', 'NUXT_STRIPE_SECRET_KEY=sk_live_named', 'Bearer sk_live_header', 'pk_live_fine,sk_live_second'])('stops the server when NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key (%s)', async (key) => {
    runtime.config = { public: { stripe: { publishableKey: key } } }

    await expect(startServer()).rejects.toThrowError(/NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key/)
  })

  it.each([
    ['key', { key: 'sk_live_legacy' }],
    ['secretKey', { publishableKey: 'pk_live_fine', secretKey: 'sk_live_wrong_place' }],
    ['options.apiKey', { publishableKey: 'pk_live_fine', options: { apiKey: 'rk_live_nested' } }],
    ['accounts.1.key', { accounts: [{ key: 'pk_live_fine' }, { key: 'sk_live_in_list' }] }],
    ['options.<property name>', { publishableKey: 'pk_live_fine', options: { sk_live_as_name: true } }],
  ])('stops the server when a secret key is in another public field (%s)', async (path, stripe) => {
    runtime.config = { public: { stripe } }

    await expect(startServer()).rejects.toThrowError(`runtimeConfig.public.stripe.${path} is a secret key`)
  })

  it('does not print the key in the error', async () => {
    runtime.config = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

    await expect(startServer()).rejects.not.toThrowError(/sk_live_swapped/)
  })

  it.each([
    ['a publishable key', { public: { stripe: { publishableKey: 'pk_live_fine' } } }],
    ['the full default config', { public: { stripe: { publishableKey: 'pk_live_fine', manualClientLoad: false, options: { locale: 'sk', betas: ['a'], stripeAccount: 'acct_1' } } } }],
    ['Slovak locales and tax IDs', { public: { stripe: { publishableKey: 'pk_live_fine', options: { locale: 'sk_SK' }, taxIdTypes: ['at_vat', 'sk_vat'] } } }],
    ['sk_ inside another word', { public: { stripe: { publishableKey: 'pk_live_fine', returnPath: '/desk_paid' } } }],
    ['an empty key', { public: { stripe: { publishableKey: '' } } }],
    ['no stripe config', { public: {} }],
    ['no public config', {}],
  ])('lets the server start with %s', async (_label, config) => {
    runtime.config = config

    const { renderPage } = await startServer()

    expect(renderPage()).toBeUndefined()
  })

  // Cloudflare Workers with a compatibility date before 2025-04-01 only know the environment during
  // a request, so the check at startup sees the config of the build
  describe('with a key that only arrives with the request', () => {
    it.each(['sk_live_swapped', 'rk_live_swapped', 'whsec_swapped', '\'sk_live_quoted\''])('does not render a page with a secret key as publishable key (%s)', async (key) => {
      runtime.config = { public: { stripe: { publishableKey: '' } } }
      runtime.requestConfig = { public: { stripe: { publishableKey: key } } }
      const { renderPage } = await startServer()

      expect(renderPage).toThrowError(/NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key.*the page is not rendered/)
      expect(renderPage).not.toThrowError(new RegExp(key.replaceAll('\'', '')))
    })

    it('does not render a page with a secret key in another public field', async () => {
      runtime.config = { public: { stripe: { publishableKey: 'pk_live_fine' } } }
      runtime.requestConfig = { public: { stripe: { publishableKey: 'pk_live_fine', options: { apiKey: 'sk_live_nested' } } } }
      const { renderPage } = await startServer()

      expect(renderPage).toThrowError('runtimeConfig.public.stripe.options.apiKey is a secret key')
    })

    it('checks every request again', async () => {
      runtime.config = { public: { stripe: { publishableKey: 'pk_live_fine' } } }
      runtime.requestConfig = { public: { stripe: { publishableKey: 'pk_live_from_env' } } }
      const { renderPage } = await startServer()
      expect(renderPage()).toBeUndefined()

      runtime.requestConfig = { public: { stripe: { publishableKey: 'sk_live_swapped' } } }

      expect(renderPage).toThrowError(/is a secret key/)
    })
  })
})
