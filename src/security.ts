import { extendRouteRules, runWithNuxtContext } from '@nuxt/kit'
import type { useLogger } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { defu } from 'defu'
import type { ModuleOptions } from './module'
import { formatStripeMessage } from './runtime/errors'
import type { StripeWarning } from './runtime/errors'
import { isDynamic, matchesRoute } from './webhook-routes'
import type { StripeWebhookRoute } from './webhook-routes'

type Policy = Record<string, string | string[] | boolean | undefined>

interface SecurityRules {
  enabled?: boolean
  rateLimiter?: unknown
  xssValidator?: false | { methods?: string[] | string }
  headers?: false | {
    contentSecurityPolicy?: false | string | Policy
    crossOriginOpenerPolicy?: false | string
    crossOriginEmbedderPolicy?: false | string
  }
}

interface CsrfRules {
  enabled?: boolean
  methodsToProtect?: string[]
}

interface RouteRules {
  security?: SecurityRules | false
  csurf?: CsrfRules | boolean
}

const STRIPE_SOURCES = {
  'script-src': ['https://js.stripe.com', 'https://*.js.stripe.com'],
  'frame-src': ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
  'connect-src': ['https://api.stripe.com'],
  'img-src': ['https://*.stripe.com'],
}

const isEmpty = (rules: object) => Object.keys(rules).length === 0
const snippet = (config: object) => `\n\n${JSON.stringify(config, null, 2)}\n`

/** The rules that have to be off for a webhook route and are not. A rule the app wrote for this route wins */
function blockingRules(nuxt: Nuxt, route: string): RouteRules {
  const { security, csurf } = nuxt.options.runtimeConfig as { security?: SecurityRules, csurf?: CsrfRules }
  const rules = defu(nuxt.options.nitro.routeRules, nuxt.options.routeRules) as Record<string, RouteRules>
  const own = rules[route] ?? {}
  const matching = Object.keys(rules)
    .filter(pattern => matchesRoute(pattern, route))
    .sort((a, b) => Number(b === route) - Number(a === route) || b.length - a.length)
    .map(pattern => rules[pattern]!)
  const blocking: RouteRules = {}

  const { csurf: routeCsurf }: RouteRules = defu({}, ...matching)
  const csrf = { ...csurf, ...typeof routeCsurf === 'object' && routeCsurf }
  if (csurf && own.csurf === undefined && routeCsurf !== false && csrf.enabled !== false && csrf.methodsToProtect?.includes('POST')) {
    blocking.csurf = false
  }

  // nuxt-security ignores `security: false` in a route rule
  const ownSecurity = own.security || {}
  const active: SecurityRules = defu({}, ...matching.map(rule => rule.security || {}), security)
  if (active.enabled) {
    const off: SecurityRules = {}
    if (active.rateLimiter && ownSecurity.rateLimiter === undefined) off.rateLimiter = false
    if (active.xssValidator && active.xssValidator.methods?.includes('POST') && ownSecurity.xssValidator === undefined) off.xssValidator = false
    if (!isEmpty(off)) blocking.security = off
  }
  return blocking
}

function reasonAgainstAuto(nuxt: Nuxt, { route, exact }: StripeWebhookRoute): string | undefined {
  if (isDynamic(route)) return 'the rule also applies to every other route that matches this pattern'
  if (!exact) return 'another handler answers the same path, the rule applies to it too. Without a method in its file name the webhook answers every method'
  if ((nuxt.options.routeRules?.[route] as RouteRules | undefined)?.security === false) return 'its route rule has `security: false`, which nuxt-security ignores'
}

function parsePolicy(policy: string | Policy): Policy {
  if (typeof policy !== 'string') return policy
  return Object.fromEntries(policy.split(';').map(directive => directive.trim().split(/\s+/)).filter(([name]) => name)
    .map(([name, ...sources]) => [name!, name === 'upgrade-insecure-requests' || sources]))
}

/** The directives of a policy that have to change for Stripe.js, with all of their sources */
function stripeDirectives(policy: Policy): Record<string, string[]> {
  const read = (name: string) => {
    const sources = policy[name]
    return typeof sources === 'string' ? sources.split(/\s+/).filter(Boolean) : Array.isArray(sources) ? sources : undefined
  }
  const directives: Record<string, string[]> = {}
  for (const [name, stripeSources] of Object.entries(STRIPE_SOURCES)) {
    // Without any of them the browser allows everything, and a new directive would block other hosts
    const sources = read(name) ?? (name === 'frame-src' ? read('child-src') : undefined) ?? read('default-src')
    const missing = stripeSources.filter(source => !sources?.includes(source))
    if (sources && missing.length) directives[name] = [...sources.filter(source => source !== '\'none\''), ...missing]
  }
  return directives
}

/**
 * Lets Stripe through nuxt-security and nuxt-csurf, or logs what the app has to change. Returns the
 * warnings it has logged.
 */
export function setupSecurity(
  nuxt: Nuxt,
  options: ModuleOptions,
  routes: StripeWebhookRoute[],
  logger: ReturnType<typeof useLogger>,
): StripeWarning[] {
  if (options.security === false) return []
  const isAuto = options.security === 'auto'
  const warnings: StripeWarning[] = []

  for (const webhook of routes) {
    // Route rules have no names for the rest of a path
    const route = webhook.route.replace(/\*\*:\w+/, '**')
    let blocking = blockingRules(nuxt, route)
    if (isAuto && webhook.exact && !isEmpty(blocking)) {
      runWithNuxtContext(nuxt, () => extendRouteRules(route, blocking as object))
      blocking = blockingRules(nuxt, route)
    }
    if (isEmpty(blocking)) continue

    const reason = reasonAgainstAuto(nuxt, webhook)
    const message = formatStripeMessage('NUXT_STRIPE_B009', { route, ...reason && { 'not changed by `auto`': reason } })
      + snippet({ routeRules: { [route]: blocking } })
    warnings.push({ code: 'NUXT_STRIPE_B009', message })
    logger.warn(message)
  }

  const security = nuxt.options.runtimeConfig.security as SecurityRules | undefined
  if (!security?.enabled || !security.headers) return warnings
  const { headers } = security
  const notes: string[] = []

  if (headers.contentSecurityPolicy) {
    const policy = parsePolicy(headers.contentSecurityPolicy)
    const directives = stripeDirectives(policy)
    if (isAuto) {
      headers.contentSecurityPolicy = { ...policy, ...directives }
    }
    else {
      const blocked = Object.entries(directives).filter(([, sources]) => !sources.includes('https:') && !sources.includes('*'))
      if (blocked.length) {
        notes.push('The Content Security Policy blocks parts of Stripe.js. Copy the snippet to your nuxt.config, or set `stripe.security: \'auto\'`.'
          + snippet({ security: { headers: { contentSecurityPolicy: Object.fromEntries(blocked) } } }))
      }
    }
  }
  if (headers.crossOriginOpenerPolicy && headers.crossOriginOpenerPolicy !== 'unsafe-none') {
    notes.push(`Connect components need \`crossOriginOpenerPolicy: 'unsafe-none'\` on their page, it is '${headers.crossOriginOpenerPolicy}'.`)
  }
  if (headers.crossOriginEmbedderPolicy && headers.crossOriginEmbedderPolicy !== 'unsafe-none') {
    notes.push(`\`crossOriginEmbedderPolicy: '${headers.crossOriginEmbedderPolicy}'\` can block the frames of Stripe. If they stay empty, set 'unsafe-none' on the pages with payments.`)
  }
  if (notes.length) logger.info(`nuxt-security: ${notes.join('\n')}`)

  return warnings
}
