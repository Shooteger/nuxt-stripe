import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadNuxt } from '@nuxt/kit'
import type { Nuxt, NuxtConfig } from '@nuxt/schema'
import type { ModuleOptions } from '../../src/module'
import { setupSecurity } from '../../src/security'
import type { StripeWebhookRoute } from '../../src/webhook-routes'

const stripeModule = fileURLToPath(new URL('../../src/module.ts', import.meta.url))

let nuxt: Nuxt | undefined

afterEach(async () => {
  await nuxt?.close()
  nuxt = undefined
})

describe('with the real modules', () => {
  // Everything the two modules read
  async function configOf(modules: string[], security: 'auto' | false) {
    nuxt = await loadNuxt({
      cwd: fileURLToPath(new URL('../fixtures/security', import.meta.url)),
      dev: false,
      ready: true,
      overrides: { modules, stripe: { security }, csurf: { encryptSecret: 'x'.repeat(32) } } as NuxtConfig,
    })
    const { routeRules, nitro, runtimeConfig } = nuxt.options
    const config = structuredClone({ routeRules, nitroRouteRules: nitro.routeRules, runtimeConfig: JSON.parse(JSON.stringify(runtimeConfig)) })
    await nuxt.close()
    return config
  }

  it.each([
    ['before', [stripeModule, 'nuxt-security', 'nuxt-csurf']],
    ['after', ['nuxt-security', 'nuxt-csurf', stripeModule]],
  ])('changes one route rule and the policy, nothing else (module %s them)', async (_order, modules) => {
    const expected = await configOf(modules, false)
    const rule = { csurf: false, security: { rateLimiter: false, xssValidator: false } }
    expected.routeRules!['/api/stripe/webhook'] = rule as never
    expected.nitroRouteRules!['/api/stripe/webhook'] = rule as never
    const policy = expected.runtimeConfig.security.headers.contentSecurityPolicy
    policy['script-src'].push('https://js.stripe.com', 'https://*.js.stripe.com')
    policy['img-src'].push('https://*.stripe.com')

    expect(await configOf(modules, 'auto')).toEqual(expected)
  })
})

describe('setupSecurity', () => {
  const webhook: StripeWebhookRoute = { route: '/api/stripe/webhook', file: 'webhook.post.ts', method: 'post', exact: true, isolated: true }
  const csurf = { methodsToProtect: ['POST'] }
  const security = { enabled: true, rateLimiter: { tokensPerInterval: 150 }, xssValidator: { methods: ['GET', 'POST'] } }

  function run(option: ModuleOptions['security'], { routes = [webhook], routeRules = {}, runtimeConfig = { csurf, security } }: {
    routes?: StripeWebhookRoute[]
    routeRules?: Record<string, object>
    runtimeConfig?: Record<string, unknown>
  } = {}) {
    const app = { options: { routeRules, nitro: { routeRules: { ...routeRules } }, runtimeConfig } } as unknown as Nuxt
    const logger = { warn: vi.fn(), info: vi.fn() }
    const warnings = setupSecurity(app, { security: option } as ModuleOptions, routes, logger as never)
    expect(logger.warn.mock.calls.map(([message]) => message)).toEqual(warnings.map(({ message }) => message))
    return { rules: app.options.nitro.routeRules, warnings, info: logger.info.mock.calls.join('\n'), runtimeConfig }
  }

  const csp = (contentSecurityPolicy: unknown) => ({ security: { enabled: true, headers: { contentSecurityPolicy } } })

  it('prints a snippet that ends the warning when it is used', () => {
    const { warnings, rules } = run(undefined)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ code: 'NUXT_STRIPE_B009', message: expect.stringContaining('route: /api/stripe/webhook') })
    expect(rules).toEqual({})

    const snippet = JSON.parse(warnings[0]!.message.split('\n\n')[1]!)
    expect(run(undefined, { routeRules: snippet.routeRules }).warnings).toEqual([])
  })

  it('is silent with `false`, and without the two modules', () => {
    expect(run(false).warnings).toEqual([])
    expect(run(undefined, { runtimeConfig: {} }).warnings).toEqual([])
    expect(run('auto', { runtimeConfig: {} }).rules).toEqual({})
  })

  it.each([
    [{ ...webhook, route: '/api/stripe/:tenant', isolated: false }, '/api/stripe/:tenant', 'every other route'],
    [{ ...webhook, route: '/api/stripe/**:slug', isolated: false }, '/api/stripe/**', 'every other route'],
    [{ ...webhook, isolated: false }, '/api/stripe/webhook', 'another handler'],
  ])('auto does not touch a route that is not isolated, and says why (%j)', (route, key, reason) => {
    const { warnings, rules } = run('auto', { routes: [route] })

    expect(rules).toEqual({})
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).toContain(reason)
    expect(warnings[0]!.message).toContain(`"${key}": {`)
  })

  it('auto keeps the rules that the app wrote for the route', () => {
    const own = { csurf: { enabled: true }, security: { rateLimiter: { tokensPerInterval: 1000 } } }
    const { rules, warnings } = run('auto', { routeRules: { [webhook.route]: own } })

    expect(rules![webhook.route]).toEqual({ csurf: own.csurf, security: { ...own.security, xssValidator: false } })
    expect(warnings).toEqual([])
  })

  it('auto keeps `security: false` of a route, but says that it has no effect', () => {
    const { rules, warnings } = run('auto', { routeRules: { [webhook.route]: { security: false } } })

    expect(rules![webhook.route]).toEqual({ security: false, csurf: false })
    expect(warnings[0]!.message).toContain('nuxt-security ignores')
  })

  it('sees rules of the app for a whole folder, the closest one counts', () => {
    const open = { csurf: false, security: { rateLimiter: false, xssValidator: false } }

    expect(run(undefined, { routeRules: { '/api/**': open } }).warnings).toEqual([])
    expect(run(undefined, { routeRules: { '/api/stripe/**': open, '/**': { csurf: true } } }).warnings).toEqual([])
    expect(run(undefined, { routeRules: { '/api/**': open, '/api/stripe/**': { csurf: { headerName: 'x' } } } }).warnings).toHaveLength(1)
  })

  describe('Content Security Policy', () => {
    const extended = (policy: unknown) =>
      (run('auto', { runtimeConfig: csp(policy) }).runtimeConfig as ReturnType<typeof csp>).security.headers.contentSecurityPolicy

    it.each([
      ['starts new directives with default-src', { 'default-src': ['\'self\''], 'img-src': ['https://*.stripe.com'] }, {
        'default-src': ['\'self\''],
        'script-src': ['\'self\'', 'https://js.stripe.com', 'https://*.js.stripe.com'],
        'frame-src': ['\'self\'', 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
        'connect-src': ['\'self\'', 'https://api.stripe.com'],
        'img-src': ['https://*.stripe.com'],
      }],
      ['extends script-src-elem, which the browser uses instead of script-src', { 'script-src': ['\'self\''], 'script-src-elem': ['\'self\'', '\'unsafe-inline\''] }, {
        'script-src': ['\'self\'', 'https://js.stripe.com', 'https://*.js.stripe.com'],
        'script-src-elem': ['\'self\'', '\'unsafe-inline\'', 'https://js.stripe.com', 'https://*.js.stripe.com'],
      }],
      ['removes \'none\'', { 'connect-src': ['\'none\''] }, { 'connect-src': ['https://api.stripe.com'] }],
      ['adds no directive that would block other hosts', { 'base-uri': ['\'none\''], 'connect-src': false }, { 'base-uri': ['\'none\''], 'connect-src': false }],
      ['keeps the frames that child-src allows', { 'child-src': 'https://video.example' }, {
        'child-src': 'https://video.example',
        'frame-src': ['https://video.example', 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
      }],
      ['reads a policy written as text', 'connect-src \'self\'; upgrade-insecure-requests;', {
        'connect-src': ['\'self\'', 'https://api.stripe.com'],
        'upgrade-insecure-requests': true,
      }],
      ['leaves a disabled policy alone', false, false],
    ])('auto %s', (_name, policy, expected) => {
      expect(extended(policy)).toEqual(expected)
    })

    it('prints what is missing, until the snippet is used', () => {
      const policy = { 'script-src': ['\'self\'', 'https:'], 'connect-src': ['\'self\''] }
      const { info } = run(undefined, { routes: [], runtimeConfig: csp(policy) })
      const snippet = JSON.parse(info.split('\n\n')[1]!).security.headers.contentSecurityPolicy

      expect(snippet).toEqual({ 'connect-src': ['\'self\'', 'https://api.stripe.com'] })
      expect(run(undefined, { routes: [], runtimeConfig: csp({ ...policy, ...snippet }) }).info).toBe('')
    })

    it.each(['auto', undefined] as const)('only prints Cross-Origin-Embedder-Policy (%s)', (option) => {
      const headers = { crossOriginEmbedderPolicy: 'credentialless' }
      const { info, runtimeConfig } = run(option, { runtimeConfig: { security: { enabled: true, headers: { ...headers } } } })

      expect(info).toContain('credentialless')
      expect(runtimeConfig.security).toEqual({ enabled: true, headers })
    })
  })
})
