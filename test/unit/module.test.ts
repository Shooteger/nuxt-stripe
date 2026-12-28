import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadNuxt } from '@nuxt/kit'
import type { Nuxt, NuxtConfig } from '@nuxt/schema'
import { devDependencies, peerDependencies } from '../../package.json'

const rootDir = fileURLToPath(new URL('../fixtures/basic', import.meta.url))
// Same module, but without the keys of `basic`, which would fill every gap
const bareDir = fileURLToPath(new URL('../fixtures/bare', import.meta.url))
const runtimeDir = fileURLToPath(new URL('../../src/runtime', import.meta.url))

// Only exists inside of a Nitro build
vi.mock('nitropack/runtime', () => ({ useNitroApp: vi.fn(), useRuntimeConfig: vi.fn() }))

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

    expect(options.runtimeConfig.stripe).toEqual({
      secretKey: 'sk_test123',
      options: { maxNetworkRetries: 3 },
      webhookSecrets: { platform: '', connect: '' },
    })
    expect(options.runtimeConfig.public.stripe).toEqual({
      publishableKey: 'pk_test123',
      options: {},
      load: 'mounted',
      advancedFraudSignals: true,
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

    expect(options.runtimeConfig.stripe).toMatchObject({
      secretKey: 'sk_from_runtime_config',
      options: { maxNetworkRetries: 2 },
    })
    expect(options.runtimeConfig.public.stripe).toMatchObject({
      publishableKey: 'pk_from_runtime_config',
      load: 'mounted',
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
    expect(await resolveViteInclude(await load())).toContain('@stripe/stripe-js/pure')
  })

  it('does not add Stripe.js to the Vite config twice', async () => {
    const include = await resolveViteInclude(await load({ vite: { optimizeDeps: { include: ['@stripe/stripe-js/pure'] } } }))

    expect(include.filter(id => id === '@stripe/stripe-js/pure')).toHaveLength(1)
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

  it('registers every server function as a Nitro auto-import', async () => {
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

    for (const name of Object.keys(await import('../../src/runtime/server/legacy'))) {
      const from = nitroConfig.imports.imports.find(entry => entry.name === name)?.from
      expect(await import(from!), name).toHaveProperty(name)
    }
  })

  // Both are needed: kit 4.7 skips Nitro plugins on Nuxt 5 with nitropack
  it('registers the key guard as a Nitro plugin and as a renderer plugin', async () => {
    const { options } = await load()
    const internal = options as unknown as { _serverPlugins?: { plugin: string }[], _rendererPlugins?: { plugin: string }[] }
    const nitroPlugins = [...options.nitro.plugins ?? [], ...(internal._serverPlugins ?? []).map(entry => entry.plugin)]

    expect(nitroPlugins).toContain(`${runtimeDir}/server/legacy/publishableKeyGuard`)
    expect(internal._rendererPlugins?.map(entry => entry.plugin)).toContain(`${runtimeDir}/server/services/publishableKeyGuard`)
  })

  it('types the hooks of both servers', async () => {
    const { options } = await load()
    const template = options.build.templates.find(t => t.filename === 'types/nuxt-stripe.d.ts')

    const contents = await template!.getContents!({} as never)
    for (const target of [`declare module 'nitropack/types'`, `declare module 'nuxt/schema'`]) expect(contents).toContain(target)
    expect(contents.split(`'stripe:webhook:error': (payload: import('${runtimeDir}/types').StripeWebhookErrorHook)`)).toHaveLength(3)
  })

  it('adds the plugin that loads Stripe.js on every page only with `load: \'global\'`', async () => {
    const plugins = (instance: Nuxt) => instance.options.plugins.map(plugin => typeof plugin === 'string' ? plugin : plugin.src)

    expect(plugins(await load()).join()).not.toContain('stripe.client')
    await nuxt!.close()
    expect(plugins(await load({ stripe: { client: { load: 'global' } } } as NuxtConfig)).join()).toContain(`${runtimeDir}/plugins/stripe.client`)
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
      ['only a client section', { client: { load: 'manual' } }],
    ])('falls back to the defaults for %s', async (_label, stripe) => {
      const { options } = await load({ stripe } as NuxtConfig)

      expect(options.runtimeConfig.stripe).toHaveProperty('secretKey')
      expect(options.runtimeConfig.public.stripe).toHaveProperty('publishableKey')
      expect(options.runtimeConfig.public.stripe).toHaveProperty('options')
    })
  })

  describe('removed and deprecated options', () => {
    it.each([
      ['stripe.server.key', { stripe: { server: { key: 'sk_test_OLD' } } }],
      ['stripe.client.key', { stripe: { client: { key: 'pk_test_OLD' } } }],
      // The old way to declare NUXT_STRIPE_KEY
      ['runtimeConfig.stripe.key', { runtimeConfig: { stripe: { key: '' } } }],
      ['runtimeConfig.public.stripe.key', { runtimeConfig: { public: { stripe: { key: 'pk_test_OLD' } } } }],
    ])('refuses the old name %s', async (path, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B005' })
      expect(error?.message).toContain(`(found: ${path})`)
      expect(error?.message).not.toContain('_OLD')
    })

    it('names a secret in the public config first', async () => {
      const overrides = { stripe: { server: { key: 'sk_live_LEAK' }, client: { key: 'sk_live_LEAK' } } }
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B001' })
      expect(error?.message).toContain('stripe.client.key')
    })

    it.each([
      [{ client: { manualClientLoad: true } }, 'manual', true],
      [{ client: { manualClientLoad: false } }, 'mounted', true],
      [{ client: { manualClientLoad: true, load: 'mounted' } }, 'mounted', true],
      [{ client: { load: 'manual' } }, 'manual', false],
    ])('turns %j into load: %s', async (stripe, expected, warns) => {
      let config: unknown
      const output = (await captureOutput(async () => {
        config = (await load({ stripe } as NuxtConfig)).options.runtimeConfig.public.stripe
      })).join('')

      expect(config).toMatchObject({ load: expected })
      expect(config).not.toHaveProperty('manualClientLoad')
      expect(output.includes('NUXT_STRIPE_B006')).toBe(warns)
    })

    it.each(['stripeAccount', 'stripeContext'])('refuses server.options.%s, also as an empty env placeholder', async (name) => {
      await expect(load({ runtimeConfig: { stripe: { options: { [name]: '' } } } } as unknown as NuxtConfig))
        .rejects.toMatchObject({ code: 'NUXT_STRIPE_B007' })
    })
  })

  describe('webhook secrets', () => {
    it('keeps the predefined names next to further ones', async () => {
      const { options } = await load({ stripe: { server: { webhookSecrets: { connect: ' whsec_a', shopTwo: '' } } } } as NuxtConfig)

      expect(options.runtimeConfig.stripe).toMatchObject({ webhookSecrets: { platform: '', connect: ' whsec_a', shopTwo: '' } })
    })

    it.each([
      ['a value that is no signing secret', { platform: 'sk_test_LEAK' }, 'platform'],
      ['a placeholder', { platform: 'whsec_...' }, 'platform'],
      ['a name that has no env variable', { 'shop-two': '' }, 'shop-two'],
      ['a secret in the place of the name', { whsec_LEAK: '' }, 'whsec_***'],
      ['a list', ['whsec_LEAK'], '0'],
    ])('refuses %s, without printing the secret', async (_label, webhookSecrets, name) => {
      const error = await load({ stripe: { server: { webhookSecrets } } } as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B008' })
      expect(error?.message).toContain(`(found: ${name})`)
      expect(error?.message).not.toContain('LEAK')
    })
  })

  describe('installed Stripe packages', () => {
    async function loadWith(id: string, version: string) {
      // In the repo, so Nuxt itself is found
      const project = await mkdtemp(fileURLToPath(new URL('../fixtures/.tmp-', import.meta.url)))
      try {
        await mkdir(join(project, 'node_modules', id), { recursive: true })
        await writeFile(join(project, 'node_modules', id, 'package.json'), JSON.stringify({ name: id, version }))
        return (await captureOutput(() => load({ modules: [fileURLToPath(new URL('../../src/module', import.meta.url))] }, project))).join('')
      }
      finally {
        await rm(project, { recursive: true, force: true })
      }
    }

    it.each([
      ['stripe', '19.3.0'],
      ['@stripe/stripe-js', '8.1.0'],
    ])('warns about %s %s, which is too old', async (id, version) => {
      const output = await loadWith(id, version)

      expect(output).toContain('NUXT_STRIPE_B010')
      expect(output).toContain(`${id}: ${version} is installed`)
    })

    it.each([
      ['stripe', '24.0.0'],
      ['stripe', '100.0.0-beta.1'],
      ['@stripe/stripe-js', '11.0.0'],
    ])('only warns that %s %s is untested', async (id, version) => {
      const output = await loadWith(id, version)

      expect(output).toContain('NUXT_STRIPE_B012')
      expect(output).toContain(`${id}: ${version} is installed`)
      expect(output).not.toContain('NUXT_STRIPE_B010')
    })

    // Fails when a new major version is added to the devDependencies and not to STRIPE_MAJORS
    it.each(['stripe', '@stripe/stripe-js'] as const)('says nothing about the oldest and the tested version of %s', async (id) => {
      const oldest = peerDependencies[id].replace('>=', '')
      const tested = devDependencies[id].replace('^', '')

      expect(await loadWith(id, oldest)).not.toMatch(/NUXT_STRIPE_B01[02]/)
      expect(await loadWith(id, tested)).not.toMatch(/NUXT_STRIPE_B01[02]/)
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
      ['stripe.client.options.<property name>', { stripe: { client: { options: { sk_live_leak: true } } } }],
      ['runtimeConfig.public.stripeSecretKey', { runtimeConfig: { public: { stripeSecretKey: 'sk_live_leak' } } }],
    ])('refuses to build when a secret key is in the public config (%s)', async (path, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B001' })
      expect(error?.message).toContain(`(found: ${path})`)
      expect(error?.message).not.toContain('leak')
    })

    it('does not mistake a locale in the public config for a secret key', async () => {
      const { options } = await load({ runtimeConfig: { public: { locale: 'sk_SK' } } } as NuxtConfig)

      expect(options.runtimeConfig.public).toMatchObject({ locale: 'sk_SK' })
    })

    it.each([
      ['module options', { stripe: { server: { secretKey: 'pk_test_LEAK' } } }],
      ['runtimeConfig', { runtimeConfig: { stripe: { secretKey: ' pk_live_LEAK' } } }],
      ['a webhook secret', { stripe: { server: { secretKey: 'whsec_LEAK' } } }],
      ['quotes around it', { stripe: { server: { secretKey: '"sk_live_LEAK"' } } }],
    ])('refuses a key that is no secret key as secretKey (%s)', async (_label, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig, bareDir).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B002' })
      expect(error?.message).not.toContain('LEAK')
    })

    it.each([
      ['a space in front', { stripe: { client: { publishableKey: ' pk_live_FINE' } } }],
      ['quotes around it', { stripe: { client: { publishableKey: '"pk_live_FINE"' } } }],
      ['only the prefix', { stripe: { client: { publishableKey: 'pk_' } } }],
      ['a secret of another kind', { stripe: { client: { publishableKey: 'postgres://shop:PASSWORD@db.example/shop' } } }],
      ['a number', { stripe: { client: { publishableKey: 123 } } }],
      ['runtimeConfig', { runtimeConfig: { public: { stripe: { publishableKey: 'Bearer PASSWORD' } } } }],
    ])('refuses anything else than a publishable key as publishableKey (%s)', async (_label, overrides) => {
      const error = await load(overrides as unknown as NuxtConfig, bareDir).then(() => undefined, (e: Error) => e)

      expect(error).toMatchObject({ code: 'NUXT_STRIPE_B011' })
      expect(error?.message).not.toMatch(/FINE|PASSWORD/)
    })

    it.each(['', 'pk_test_fine', 'pk_live_fine'])('builds with the publishable key %j', async (publishableKey) => {
      const { options } = await load({ stripe: { client: { publishableKey } } } as NuxtConfig, bareDir)

      expect(options.runtimeConfig.public.stripe).toMatchObject({ publishableKey })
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

      expect(output.includes('NUXT_STRIPE_B003')).toBe(expected)
      expect(output).not.toMatch(/AAAA|BBBB/)
    })

    it('warns about server options that cannot go through the runtime config', async () => {
      const output = await captureOutput(() => load({
        stripe: { server: { options: { httpClient: { makeRequest() {} }, timeout: 1000 } } },
      } as NuxtConfig))

      const warning = output.find(line => line.includes('NUXT_STRIPE_B004'))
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

    it('says nothing about a plain config', async () => {
      const output = await captureOutput(() => load())

      expect(output.join('')).not.toContain('NUXT_STRIPE_')
    })
  })
})
