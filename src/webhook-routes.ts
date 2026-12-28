import { readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { getLayerDirectories, resolveFiles, resolvePath, runWithNuxtContext } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { stripLiteral } from 'strip-literal'

export interface StripeWebhookRoute {
  route: string
  file: string
  /** From the file name or the handler entry, in lower case. undefined = every method */
  method: string | undefined
  /** The path has no variable part, and no other handler has the same one */
  exact: boolean
  /**
   * No other handler can answer the path, also not in another spelling. Nuxt applies a route rule for
   * `/api/webhook` to `/api/Webhook` and `/api/webhook//` too, and those reach a catch-all route
   */
  isolated: boolean
}

type Handler = Omit<StripeWebhookRoute, 'exact' | 'isolated'>

interface ConfiguredHandler {
  handler: string
  route?: string
  method?: string
  middleware?: boolean
}

const WEBHOOK = /^\s*export\s+default\s+defineStripeWebhook\s*[<(]/m

export const isDynamic = (route: string) => /[:*]/.test(route)

/** Whether a route pattern can match the path, in upper or lower case. Unsure means yes, for example for `:path+` of Nitro 3 */
export function matchesRoute(pattern: string, path: string): boolean {
  const parts = pattern.toLowerCase().split('/')
  const segments = path.toLowerCase().split('/')
  for (const [index, part] of parts.entries()) {
    if (part.startsWith('**') || /:.*[+*?]$/.test(part)) return true
    if (index >= segments.length || (part !== segments[index] && !isDynamic(part))) return false
  }
  return parts.length === segments.length
}

// The same rules as in Nitro
function parseFile(path: string, prefix: string) {
  const [, name, method, env] = path
    .replace(/\.[a-z]+$/i, '')
    .match(/^(.*?)(?:\.(connect|delete|get|head|options|patch|post|put|trace))?(?:\.(dev|prod|prerender))?$/)!
  const route = `${prefix}/${name}`
    .replace(/\([^(/]+\)\//g, '')
    .replace(/\[\.{3}\]/g, '**')
    .replace(/\[\.{3}(\w+)\]/g, '**:$1')
    .replace(/\[([^/\]]+)\]/g, ':$1')
    .replace(/\/index$/, '') || '/'
  return { route, method, env }
}

async function scanHandlers(nuxt: Nuxt): Promise<Handler[]> {
  const handlers = new Map<string, Handler>()
  const serverDirs = [...getLayerDirectories(nuxt).map(layer => layer.server), ...(nuxt.options.nitro.scanDirs ?? []) as string[]]
  for (const [folder, prefix] of [['api', '/api'], ['routes', '']] as const) {
    for (const serverDir of serverDirs) {
      const dir = `${serverDir.replace(/\/$/, '')}/${folder}`
      for (const file of await resolveFiles(dir, '**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}')) {
        const { route, method, env } = parseFile(relative(dir, file).replaceAll('\\', '/'), prefix)
        if (env && env !== (nuxt.options.dev ? 'dev' : 'prod')) continue
        // The first layer wins, like in Nitro
        const key = `${method} ${route}`
        if (!handlers.has(key)) handlers.set(key, { route, method, file })
      }
    }
  }
  return [...handlers.values()]
}

async function configuredHandlers(nuxt: Nuxt): Promise<Handler[]> {
  // Nuxt can put the same entries in both
  const handlers = new Set([...nuxt.options.serverHandlers, ...nuxt.options.nitro.handlers ?? []] as ConfiguredHandler[])
  return Promise.all([...handlers].flatMap(({ route, handler, method, middleware }) => route && !middleware
    ? [resolvePath(handler).then(file => ({
        route: route.replace(/(.)\/$/, '$1'),
        method: method?.toLowerCase(),
        file,
      }))]
    : []))
}

async function isWebhook({ file }: Handler): Promise<boolean> {
  if (/[\\/]node_modules[\\/]/.test(file)) return false
  // Virtual handlers have no file
  const source = await readFile(file, 'utf8').catch(() => '')
  return source.includes('defineStripeWebhook') && WEBHOOK.test(stripLiteral(source))
}

/** Finds the server routes that export a `defineStripeWebhook()` call */
export async function findWebhookRoutes(nuxt: Nuxt): Promise<StripeWebhookRoute[]> {
  // Kit needs the context for aliases and ignored files
  const handlers = await runWithNuxtContext(nuxt, async () => [...await scanHandlers(nuxt), ...await configuredHandlers(nuxt)])
  const webhooks: StripeWebhookRoute[] = []
  for (const handler of handlers) {
    if (!await isWebhook(handler)) continue
    const { route } = handler
    const others = handlers.filter(other => other !== handler && matchesRoute(other.route, route))
    const exact = !isDynamic(route) && !others.some(other => other.route === route)
    webhooks.push({ ...handler, exact, isolated: exact && !others.length })
  }
  return webhooks
}
