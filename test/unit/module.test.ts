import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadNuxt } from '@nuxt/kit'
import type { Nuxt, NuxtConfig } from '@nuxt/schema'

const rootDir = fileURLToPath(new URL('../fixtures/basic', import.meta.url))
const runtimeDir = fileURLToPath(new URL('../../src/runtime', import.meta.url))

let nuxt: Nuxt | undefined

// Loads the fixture with the real module installed (modules run, nothing is built)
async function load(overrides: NuxtConfig = {}) {
  nuxt = await loadNuxt({ cwd: rootDir, dev: false, ready: true, overrides })
  return nuxt
}

afterEach(async () => {
  await nuxt?.close()
  nuxt = undefined
})

describe('module setup', () => {
  it('writes module options to private and public runtime config', async () => {
    const { options } = await load()

    expect(options.runtimeConfig.stripe).toEqual({ secretKey: 'sk_test123', options: { maxNetworkRetries: 3 } })
    expect(options.runtimeConfig.public.stripe).toEqual({
      publishableKey: 'pk_test123',
      options: {},
      manualClientLoad: false,
    })
  })

  it('never exposes the secret key in the public runtime config', async () => {
    const { options } = await load()

    expect(JSON.stringify(options.runtimeConfig.public)).not.toContain('sk_test123')
    expect(options.runtimeConfig.public.stripe).not.toHaveProperty('secretKey')
  })

  it('lets values set in runtimeConfig win over module options', async () => {
    const { options } = await load({
      runtimeConfig: {
        stripe: { secretKey: 'sk_from_runtime_config', options: { maxNetworkRetries: 2 } },
        public: { stripe: { publishableKey: 'pk_from_runtime_config' } },
      },
    })

    expect(options.runtimeConfig.stripe).toEqual({
      secretKey: 'sk_from_runtime_config',
      options: { maxNetworkRetries: 2 },
    })
    expect(options.runtimeConfig.public.stripe).toMatchObject({
      publishableKey: 'pk_from_runtime_config',
      manualClientLoad: false,
    })
  })

  it('registers the #stripe/server alias on nuxt.options.alias (so every tsconfig gets it)', async () => {
    const { options } = await load()

    expect(options.alias['#stripe/server']).toBe(`${runtimeDir}/server/services`)
  })

  it('transpiles the runtime directory', async () => {
    const { options } = await load()

    expect(options.build.transpile).toContain(runtimeDir)
  })

  it('pre-bundles Stripe.js for the Vite dev server when it is installed', async () => {
    const { options } = await load()

    expect(options.vite.optimizeDeps?.include).toContain('@stripe/stripe-js')
  })

  it('does not add Stripe.js to the Vite config twice', async () => {
    const { options } = await load({ vite: { optimizeDeps: { include: ['@stripe/stripe-js'] } } })

    expect(options.vite.optimizeDeps?.include?.filter(id => id === '@stripe/stripe-js')).toHaveLength(1)
  })

  it('auto-imports useClientStripe without relying on directory scanning', async () => {
    const instance = await load({ imports: { scan: false } })
    const imports: { name: string, from: string }[] = []
    await instance.callHook('imports:extend', imports as never)

    expect(imports).toContainEqual(expect.objectContaining({
      name: 'useClientStripe',
      from: `${runtimeDir}/composables/useClientStripe`,
    }))
  })

  it('registers useServerStripe as a Nitro auto-import and inlines the runtime', async () => {
    const instance = await load()
    // Other modules' nitro:config hooks run too, so give them the fields they write to
    const nitroConfig = {
      imports: { imports: [] as { name: string, from: string }[] },
      externals: { inline: ['other'] },
      virtual: {},
      alias: {},
      handlers: [],
      plugins: [],
      publicAssets: [],
    }
    await instance.callHook('nitro:config', nitroConfig as never)

    expect(nitroConfig.imports.imports).toContainEqual(expect.objectContaining({
      name: 'useServerStripe',
      from: `${runtimeDir}/server/services/useServerStripe`,
    }))
    // Existing externals settings are kept
    expect(nitroConfig.externals.inline).toEqual(expect.arrayContaining(['other', `${runtimeDir}`]))
  })

  it('registers the Nitro plugin that guards the publishable key from the environment', async () => {
    const { options } = await load()

    expect(options.nitro.plugins).toContainEqual(expect.stringContaining('server/plugins/publishableKeyGuard'))
  })

  it('adds the H3EventContext._stripe type template for both Nuxt and Nitro', async () => {
    const { options } = await load()
    const template = options.build.templates.find(t => t.filename === 'types/nuxt-stripe.d.ts')

    expect(template).toBeDefined()
    const contents = await template!.getContents!({} as never)
    expect(contents).toContain(`declare module 'h3'`)
    expect(contents).toContain(`_stripe?: import('stripe').default`)
  })

  describe('config merging', () => {
    it('keeps a key from the module options when runtimeConfig only holds the empty env placeholder', async () => {
      const { options } = await load({
        runtimeConfig: {
          stripe: { secretKey: '' },
          public: { stripe: { publishableKey: '' } },
        },
      })

      expect(options.runtimeConfig.stripe).toMatchObject({ secretKey: 'sk_test123' })
      expect(options.runtimeConfig.public.stripe).toMatchObject({ publishableKey: 'pk_test123' })
    })

    it('replaces arrays instead of concatenating them', async () => {
      const { options } = await load({
        stripe: { client: { options: { betas: ['a'] } } },
        runtimeConfig: { public: { stripe: { options: { betas: ['a', 'b'] } } } },
      } as NuxtConfig)

      expect(options.runtimeConfig.public.stripe).toMatchObject({ options: { betas: ['a', 'b'] } })
    })

    it.each([
      ['null sections', { server: null, client: null }],
      ['an empty object', {}],
      ['only a client section', { client: { manualClientLoad: true } }],
    ])('falls back to the defaults for %s', async (_label, stripe) => {
      const { options } = await load({ stripe } as NuxtConfig)

      expect(options.runtimeConfig.stripe).toHaveProperty('secretKey')
      expect(options.runtimeConfig.public.stripe).toHaveProperty('publishableKey')
      expect(options.runtimeConfig.public.stripe).toHaveProperty('options')
    })
  })

  describe('guards', () => {
    it.each([
      ['module options', 'publishableKey', { stripe: { client: { publishableKey: 'sk_live_leak' } } }],
      ['runtimeConfig', 'publishableKey', { runtimeConfig: { public: { stripe: { publishableKey: 'rk_live_leak' } } } }],
      ['leading space', 'publishableKey', { stripe: { client: { publishableKey: ' sk_live_leak' } } }],
      ['webhook secret', 'publishableKey', { stripe: { client: { publishableKey: 'whsec_leak' } } }],
      ['legacy key field', 'key', { stripe: { client: { key: 'sk_live_leak' } } }],
      ['another public field', 'secretKey', { runtimeConfig: { public: { stripe: { secretKey: 'sk_live_leak' } } } }],
      ['nested in the options', 'options.apiKey', { stripe: { client: { options: { apiKey: 'sk_live_leak' } } } }],
      ['quotes around the key', 'publishableKey', { stripe: { client: { publishableKey: "'sk_live_leak'" } } }],
      ['the name of the variable', 'publishableKey', { stripe: { client: { publishableKey: 'STRIPE_SECRET_KEY=sk_live_leak' } } }],
      ['behind the publishable key', 'publishableKey', { runtimeConfig: { public: { stripe: { publishableKey: 'pk_live_fine sk_live_leak' } } } }],
      ['as a property name', 'options.<property name>', { stripe: { client: { options: { sk_live_leak: true } } } }],
    ])('refuses to start when a secret key is in the public config (%s)', async (_label, path, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error?.message).toContain(`(\`runtimeConfig.public.stripe.${path}\`) is a secret key`)
      expect(error?.message).not.toContain('leak')
    })

    it('warns about server options that cannot go through the runtime config', async () => {
      const output: string[] = []
      const capture = (chunk: unknown) => {
        output.push(String(chunk))
        return true
      }
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture)
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture)
      try {
        await load({
          stripe: { server: { options: { httpClient: { makeRequest() {} }, timeout: 1000 } } },
        } as NuxtConfig)
      }
      finally {
        stderr.mockRestore()
        stdout.mockRestore()
      }

      const warning = output.find(line => line.includes('stripe.server.options'))
      expect(warning).toContain('httpClient')
      expect(warning).not.toContain('timeout')
    })

    it('removes those options from the runtime config instead of passing on a broken copy', async () => {
      class FakeAgent {
        keepAlive = true
      }
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      let config: unknown
      try {
        const { options } = await load({
          stripe: {
            server: {
              options: {
                httpAgent: new FakeAgent(),
                appInfo: { name: 'app', version: '1.0.0', callback() {} },
                timeout: 1000,
              },
            },
          },
        } as NuxtConfig)
        config = options.runtimeConfig.stripe
      }
      finally {
        stderr.mockRestore()
        stdout.mockRestore()
      }

      expect(config).toMatchObject({
        options: { appInfo: { name: 'app', version: '1.0.0' }, timeout: 1000, maxNetworkRetries: 3 },
      })
      const serverOptions = (config as { options: Record<string, unknown> }).options
      expect(serverOptions).not.toHaveProperty('httpAgent')
      expect(serverOptions.appInfo).not.toHaveProperty('callback')
    })

    it('does not warn for plain server options', async () => {
      const output: string[] = []
      const capture = (chunk: unknown) => {
        output.push(String(chunk))
        return true
      }
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture)
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture)
      try {
        await load()
      }
      finally {
        stderr.mockRestore()
        stdout.mockRestore()
      }

      expect(output.join('')).not.toContain('stripe.server.options')
    })
  })
})
