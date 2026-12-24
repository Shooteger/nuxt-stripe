import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadNuxt } from '@nuxt/kit'
import type { Nuxt, NuxtConfig } from '@nuxt/schema'

const rootDir = fileURLToPath(new URL('../fixtures/basic', import.meta.url))
// Same module, but without the keys of `basic`, which would fill every gap
const bareDir = fileURLToPath(new URL('../fixtures/bare', import.meta.url))
const runtimeDir = fileURLToPath(new URL('../../src/runtime', import.meta.url))

let nuxt: Nuxt | undefined

// Loads the fixture with the real module installed (modules run, nothing is built)
async function load(overrides: NuxtConfig = {}, cwd = rootDir) {
  nuxt = await loadNuxt({ cwd, dev: false, ready: true, overrides })
  return nuxt
}

// Runs `fn` and returns what was logged meanwhile
async function captureOutput(fn: () => Promise<unknown>): Promise<string[]> {
  const output: string[] = []
  const capture = (chunk: unknown) => {
    output.push(String(chunk))
    return true
  }
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture)
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture)
  try {
    await fn()
  }
  finally {
    stderr.mockRestore()
    stdout.mockRestore()
  }
  return output
}

// Vite config as the builder sees it: `extendViteConfig` works through a hook
async function resolveViteInclude(instance: Nuxt) {
  const config = { optimizeDeps: { include: [...instance.options.vite.optimizeDeps?.include ?? []] } }
  await instance.callHook('vite:extend', { config, nuxt: instance } as never)
  return config.optimizeDeps.include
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

    // The fixture runs on Nitro 2; the `nuxt/server` variant is covered by scripts/matrix.mjs
    expect(options.alias['#stripe/server']).toBe(`${runtimeDir}/server/legacy`)
  })

  it('transpiles the runtime directory', async () => {
    const { options } = await load()

    expect(options.build.transpile).toContain(runtimeDir)
  })

  it('pre-bundles Stripe.js for the Vite dev server when it is installed', async () => {
    expect(await resolveViteInclude(await load())).toContain('@stripe/stripe-js')
  })

  it('does not add Stripe.js to the Vite config twice', async () => {
    const include = await resolveViteInclude(await load({ vite: { optimizeDeps: { include: ['@stripe/stripe-js'] } } }))

    expect(include.filter(id => id === '@stripe/stripe-js')).toHaveLength(1)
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

  it('registers useServerStripe as a Nitro auto-import', async () => {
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
      from: `${runtimeDir}/server/legacy/useServerStripe`,
    }))
  })

  // Both are needed: kit 4.7 skips Nitro plugins on Nuxt 5 with nitropack
  it('registers the key guard as a Nitro plugin and as a renderer plugin', async () => {
    const { options } = await load()
    const internal = options as unknown as { _serverPlugins?: { plugin: string }[], _rendererPlugins?: { plugin: string }[] }
    const nitroPlugins = [...options.nitro.plugins ?? [], ...(internal._serverPlugins ?? []).map(entry => entry.plugin)]

    expect(nitroPlugins).toContain(`${runtimeDir}/server/legacy/publishableKeyGuard`)
    expect(internal._rendererPlugins?.map(entry => entry.plugin)).toContain(`${runtimeDir}/server/plugins/publishableKeyGuard`)
  })

  it('adds the H3EventContext._stripe type template for both Nuxt and Nitro', async () => {
    const { options } = await load()
    const template = options.build.templates.find(t => t.filename === 'types/nuxt-stripe.d.ts')

    expect(template).toBeDefined()
    const contents = await template!.getContents!({} as never)
    expect(contents).toContain(`declare module 'h3'`)
    expect(contents).toContain(`declare module 'nuxt/schema'`)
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

  describe('legacy `key` (v1, @unlok-co/nuxt-stripe)', () => {
    it.each([
      ['module options', { stripe: { server: { key: 'sk_test_OLD' }, client: { key: 'pk_test_OLD' } } }, ['`stripe.server.key`', '`stripe.client.key`']],
      ['runtimeConfig', { runtimeConfig: { stripe: { key: 'sk_test_OLD' }, public: { stripe: { key: 'pk_test_OLD' } } } }, ['`runtimeConfig.stripe.key`', '`runtimeConfig.public.stripe.key`']],
    ])('moves it to the new name and warns (%s)', async (_label, overrides, sources) => {
      let config: Nuxt['options']['runtimeConfig'] | undefined
      const output = (await captureOutput(async () => {
        config = (await load(overrides as unknown as NuxtConfig, bareDir)).options.runtimeConfig
      })).join('')

      expect(config?.stripe).toMatchObject({ secretKey: 'sk_test_OLD' })
      expect(config?.public.stripe).toMatchObject({ publishableKey: 'pk_test_OLD' })
      // Not serialized a second time
      expect(config?.stripe).not.toHaveProperty('key')
      expect(config?.public.stripe).not.toHaveProperty('key')
      for (const source of sources) expect(output).toContain(source)
      expect(output).toContain('NUXT_STRIPE_SECRET_KEY')
      expect(output).toContain('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY')
      expect(output).not.toContain('_OLD')
    })

    // Otherwise an upgrade would silently switch to the key of another Stripe account
    it.each([
      ['a leftover in runtimeConfig, the key in the module options', {
        stripe: { server: { secretKey: 'sk_test_NEW' }, client: { publishableKey: 'pk_test_NEW' } },
        runtimeConfig: { stripe: { key: 'sk_test_OLD' }, public: { stripe: { key: 'pk_test_OLD' } } },
      }, ['`runtimeConfig.stripe.key` is ignored', '`runtimeConfig.public.stripe.key` is ignored']],
      ['a leftover in the module options, the key in runtimeConfig', {
        stripe: { server: { key: 'sk_test_OLD' }, client: { key: 'pk_test_OLD' } },
        runtimeConfig: { stripe: { secretKey: 'sk_test_NEW' }, public: { stripe: { publishableKey: 'pk_test_NEW' } } },
      }, ['`stripe.server.key` is ignored', '`stripe.client.key` is ignored']],
      ['both in one place', {
        stripe: { server: { key: 'sk_test_OLD', secretKey: 'sk_test_NEW' }, client: { key: 'pk_test_OLD', publishableKey: 'pk_test_NEW' } },
      }, ['`stripe.server.key` is ignored', '`stripe.client.key` is ignored']],
    ])('never replaces a key with the new name (%s)', async (_label, overrides, warnings) => {
      let config: Nuxt['options']['runtimeConfig'] | undefined
      const output = (await captureOutput(async () => {
        config = (await load(overrides as unknown as NuxtConfig, bareDir)).options.runtimeConfig
      })).join('')

      expect(config?.stripe).toMatchObject({ secretKey: 'sk_test_NEW' })
      expect(config?.public.stripe).toMatchObject({ publishableKey: 'pk_test_NEW' })
      expect(JSON.stringify(config)).not.toContain('_OLD')
      for (const warning of warnings) expect(output).toContain(warning)
      expect(output).not.toContain('still works')
      expect(output).not.toMatch(/_OLD|_NEW/)
    })

    it('prefers runtimeConfig over the module options when both only have the old name', async () => {
      let config: Nuxt['options']['runtimeConfig'] | undefined
      await captureOutput(async () => {
        config = (await load({
          stripe: { server: { key: 'sk_test_options' } },
          runtimeConfig: { stripe: { key: 'sk_test_runtime', secretKey: '' } },
        } as unknown as NuxtConfig, bareDir)).options.runtimeConfig
      })

      expect(config?.stripe).toMatchObject({ secretKey: 'sk_test_runtime' })
    })

    // The old way to declare NUXT_PUBLIC_STRIPE_KEY: left in place, Nitro would fill it from the env
    it('removes an empty placeholder without losing a configured key', async () => {
      let config: Nuxt['options']['runtimeConfig'] | undefined
      const output = await captureOutput(async () => {
        config = (await load({ runtimeConfig: { stripe: { key: '' }, public: { stripe: { key: '' } } } } as unknown as NuxtConfig)).options.runtimeConfig
      })

      expect(config?.stripe).toMatchObject({ secretKey: 'sk_test123' })
      expect(config?.stripe).not.toHaveProperty('key')
      expect(config?.public.stripe).toMatchObject({ publishableKey: 'pk_test123' })
      expect(config?.public.stripe).not.toHaveProperty('key')
      expect(output.join('')).toContain('`runtimeConfig.stripe.key`')
    })

    it('says nothing when only the new names are used', async () => {
      const output = await captureOutput(() => load())

      expect(output.join('')).not.toContain('.key`')
    })

    // `publishableKey` is fine here, so only the check of the old field can catch it
    it.each([
      ['stripe.client.key', { stripe: { client: { key: 'sk_live_LEAK' } } }],
      ['runtimeConfig.public.stripe.key', { runtimeConfig: { public: { stripe: { key: ' rk_live_LEAK' } } } }],
    ])('still fails for a secret key in %s', async (path, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error?.message).toContain(`\`${path}\` is a secret key`)
      expect(error?.message).not.toContain('LEAK')
    })
  })

  describe('guards', () => {
    it.each([
      ['stripe.client.publishableKey', { stripe: { client: { publishableKey: 'sk_live_leak' } } }],
      ['runtimeConfig.public.stripe.publishableKey', { runtimeConfig: { public: { stripe: { publishableKey: 'rk_live_leak' } } } }],
      ['stripe.client.publishableKey', { stripe: { client: { publishableKey: ' sk_live_leak' } } }],
      ['stripe.client.publishableKey', { stripe: { client: { publishableKey: '"sk_live_leak"' } } }],
      ['stripe.client.publishableKey', { stripe: { client: { publishableKey: 'whsec_leak' } } }],
      ['runtimeConfig.public.stripe.secretKey', { runtimeConfig: { public: { stripe: { secretKey: 'sk_live_leak' } } } }],
      ['stripe.client.options.apiKey', { stripe: { client: { options: { apiKey: 'sk_live_leak' } } } }],
      ['runtimeConfig.public.stripeSecretKey', { runtimeConfig: { public: { stripeSecretKey: 'sk_live_leak' } } }],
    ])('refuses to build when a secret key is in the public config (%s)', async (path, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error?.message).toContain(`\`${path}\` is a secret key`)
      expect(error?.message).not.toContain('leak')
    })

    it('does not mistake a locale in the public config for a secret key', async () => {
      const { options } = await load({ runtimeConfig: { public: { locale: 'sk_SK' } } } as NuxtConfig)

      expect(options.runtimeConfig.public).toMatchObject({ locale: 'sk_SK' })
    })

    it.each([
      ['module options', { stripe: { server: { secretKey: 'pk_test_LEAK' } } }],
      ['runtimeConfig', { runtimeConfig: { stripe: { secretKey: ' pk_live_LEAK' } } }],
      ['a legacy key', { runtimeConfig: { stripe: { key: 'pk_live_LEAK' } } }],
      ['a webhook secret', { stripe: { server: { secretKey: 'whsec_LEAK' } } }],
    ])('refuses a key that is no secret key as secretKey (%s)', async (_label, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig, bareDir).then(() => undefined, (e: Error) => e)

      expect(error?.message).toMatch(/`stripe\.server\.secretKey`.* is a publishable key/)
      expect(error?.message).not.toContain('LEAK')
    })

    it.each([
      ['sk_test_AAAA', 'pk_live_BBBB', true],
      ['sk_org_live_AAAA', 'pk_test_BBBB', true],
      ['rk_live_AAAA', 'pk_live_BBBB', false],
      // Usual setup: one key in the config, the other one only in the environment of the server
      ['', 'pk_live_BBBB', false],
    ])('warns about mixed test and live keys (%s, %s: %s)', async (secretKey, publishableKey, expected) => {
      const output = (await captureOutput(() => load({
        stripe: { server: { secretKey }, client: { publishableKey } },
      } as NuxtConfig, bareDir))).join('')

      expect(output.includes('Use two keys of the same mode')).toBe(expected)
      expect(output).not.toMatch(/AAAA|BBBB/)
    })

    it('warns about server options that cannot go through the runtime config', async () => {
      const output = await captureOutput(() => load({
        stripe: { server: { options: { httpClient: { makeRequest() {} }, timeout: 1000 } } },
      } as NuxtConfig))

      const warning = output.find(line => line.includes('stripe.server.options'))
      expect(warning).toContain('httpClient')
      expect(warning).not.toContain('timeout')
    })

    it('removes those options from the runtime config instead of passing on a broken copy', async () => {
      class FakeAgent {
        keepAlive = true
      }
      let config: unknown
      await captureOutput(async () => {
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
      })

      expect(config).toMatchObject({
        options: { appInfo: { name: 'app', version: '1.0.0' }, timeout: 1000, maxNetworkRetries: 3 },
      })
      const serverOptions = (config as { options: Record<string, unknown> }).options
      expect(serverOptions).not.toHaveProperty('httpAgent')
      expect(serverOptions.appInfo).not.toHaveProperty('callback')
    })

    it('does not warn for plain server options', async () => {
      const output = await captureOutput(() => load())

      expect(output.join('')).not.toContain('stripe.server.options')
    })
  })
})
