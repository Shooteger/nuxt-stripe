import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Server } from 'node:net'
import { relative } from 'node:path'
import { BroadcastChannel } from 'node:worker_threads'
import type { useLogger } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { version } from '../../package.json'
import { stripeMessage } from '../runtime/errors'
import type { StripeErrorCode, StripeWarning } from '../runtime/errors'
import type { StripeDevtoolsMessage, StripeDevtoolsRequest } from '../runtime/server/devtools'
import { modeMismatch } from '../runtime/utils/keys'
import { findWebhookRoutes, isDynamic } from '../webhook-routes'
import type { StripeWebhookRoute } from '../webhook-routes'
import { createActions, readOnlyReason, replayRoute, routePath } from './actions'
import type { Setup } from './actions'
import { registerAgentTools } from './agent'
import type { AgentHost, Overview } from './agent'
import { createCli, findCli } from './cli'
import { createConnect, LINK_PATH } from './connect'
import { handledTypes, listenArgs, listenCommand } from './listen'
import { createState } from './state'
import { TRIGGER_EVENTS } from './trigger-events'
import { buildPanel } from './view'
import type { PanelSpec } from './view'

/** The parts of the DevTools 4 context that are used here */
interface DevtoolsContext {
  createJsonRenderer(spec: PanelSpec): { view: unknown, updateSpec(spec: PanelSpec): void }
  docks: { register(entry: Record<string, unknown>): unknown }
  rpc: { register(fn: { name: string, type: 'action', handler: (input: Record<string, unknown> | undefined) => unknown }): void }
  agent: AgentHost
  viteServer?: { middlewares: { use(path: string, handler: (req: IncomingMessage, res: ServerResponse) => void): void } }
  viteConfig: { server: { allowedHosts?: true | string[] }, devtools?: { config?: { clientAuth?: boolean } } }
}

// An image, not the name of an icon set: those are loaded from the internet
const ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#7a73ff" stroke-width="2"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/></svg>')}`

/**
 * Adds the DevTools panel, the MCP tools and the checks in the terminal. Called at the end of the
 * module setup, only in development. `warnings` still grows until `modules:done`.
 */
export function setupDevtools(
  nuxt: Nuxt,
  warnings: readonly StripeWarning[],
  logger: ReturnType<typeof useLogger>,
  stripeJsVersion: string | undefined,
): void {
  // Read by the Nitro plugin, which runs in a worker with a copy of the environment
  const name = `nuxt-stripe:${randomUUID()}`
  process.env.__NUXT_STRIPE_DEVTOOLS__ = name
  const channel = new BroadcastChannel(name)
  channel.unref()
  let context: DevtoolsContext | undefined
  let server: Server | undefined
  let routes: StripeWebhookRoute[] = []
  let refresh = () => {}

  const state = createState(() => refresh())

  const actions = createActions({ state, setup, send: message => channel.postMessage(message) })

  const connect = createConnect({ state, actions, appUrl: () => origin() + routePath(nuxt.options.app, '/'), onChange: () => refresh() })

  const cli = createCli({
    assertAllowed: actions.assertAllowed,
    key: async () => (await actions.request({ kind: 'key' })).key ?? '',
    routes: () => Object.fromEntries(cliRoutes().map(route => [route.route, argsOf(route)])),
    events: triggerEvents,
    accounts: () => state.accounts.map(({ id }) => id),
    onChange: () => refresh(),
    onSecrets: secrets => channel.postMessage({ v: 1, kind: 'listen', secrets } satisfies StripeDevtoolsRequest),
  })

  nuxt.hook('close', () => {
    cli.stopAll()
    channel.close()
  })

  channel.onmessage = (event) => {
    const message = (event as { data: StripeDevtoolsMessage }).data
    state.add(message)
    actions.onMessage(message)
    // The server starts again after every change of its code, and has forgotten the secrets
    if (message.kind === 'config') {
      if (message.mode === 'test') channel.postMessage({ v: 1, kind: 'listen', secrets: cli.secrets() } satisfies StripeDevtoolsRequest)
      else cli.stopAll()
    }
  }

  // The types the app handles first
  function triggerEvents(): string[] {
    const handled = routes.flatMap(({ file }) => handledTypes(file) ?? []).filter(type => /^[\w.[\]]+$/.test(type))
    return [...new Set([...handled, ...TRIGGER_EVENTS])]
  }

  function setup(): Setup {
    const address = server?.address()
    const devtools = nuxt.options.devtools as { disableAuthorization?: boolean } | undefined
    const hosts = [nuxt.options.devServer.allowedHosts, nuxt.options.vite.server?.allowedHosts, context?.viteConfig.server.allowedHosts]
    return {
      address: address && typeof address === 'object' ? address : undefined,
      https: !!nuxt.options.devServer.https,
      baseURL: nuxt.options.app.baseURL,
      authorization: !devtools?.disableAuthorization
        && context?.viteConfig.devtools?.config?.clientAuth !== false
        && process.env.VITE_DEVTOOLS_DISABLE_CLIENT_AUTH !== 'true',
      allowedHosts: hosts.includes(true) ? true : hosts.flatMap(host => Array.isArray(host) ? host : []),
      routes,
    }
  }

  const versions = {
    '@shooteger/nuxt-stripe': version,
    'nuxt': nuxt._version,
    '@stripe/stripe-js': stripeJsVersion,
  }

  function overview(): Overview {
    const report = state.server
    const { secret, publishable } = report?.maskedKeys ?? {}
    const found: StripeWarning[] = [...warnings]
    const add = (code: StripeErrorCode, details?: Record<string, string>) => found.push({ code, message: stripeMessage(code, details) })
    if (report?.mode === 'none') add('NUXT_STRIPE_E001')
    if (report?.isWrongKey) add('NUXT_STRIPE_E002')
    const mismatch = modeMismatch(secret, publishable)
    if (mismatch && !warnings.some(({ code }) => code === 'NUXT_STRIPE_B003')) add('NUXT_STRIPE_E007', mismatch)

    const { webhookSecrets = {} } = (nuxt.options.runtimeConfig.stripe ?? {}) as { webhookSecrets?: Record<string, string> }
    return {
      mode: report?.mode ?? 'starting',
      maskedKeys: { secret, publishable },
      versions: { ...versions, stripe: report?.stripeVersion },
      apiVersion: report?.apiVersion,
      webhookSecrets: Object.fromEntries(Object.keys(webhookSecrets).map(name => [name, report?.secretNames.includes(name) ? 'set' : 'missing'])),
      routes: routes.map(route => ({
        ...route,
        file: relative(nuxt.options.rootDir, route.file),
        stripeCli: cli.listener(route.route)?.status ?? 'stopped',
      })),
      warnings: found,
      readOnly: readOnlyReason(state, setup()),
    }
  }

  function origin(): string {
    const { address, https } = setup()
    return `${https ? 'https' : 'http'}://localhost:${address?.port ?? nuxt.options.devServer.port}`
  }

  // The CLI needs a real address
  const cliRoutes = () => routes.filter(({ route }) => !isDynamic(route))
  const argsOf = ({ file, route }: StripeWebhookRoute) => listenArgs(file, origin() + routePath(nuxt.options.app, route))
  const commands = () => Object.fromEntries(routes.map(route => [route.route, listenCommand(argsOf(route))]))

  nuxt.hook('modules:done', async () => {
    routes = await findWebhookRoutes(nuxt)
  })
  nuxt.hook('builder:watch', async (_event, path) => {
    if (!/\.[cm]?[jt]s$/.test(path)) return
    routes = await findWebhookRoutes(nuxt)
    cli.update()
    refresh()
  })

  nuxt.hook('listen', (listening) => {
    server = listening
    const lines = Object.values(commands())
    if (lines.length) logger.info(['To receive the events of your Stripe test account here, run:', ...lines].join('\n  '))
    refresh()
  })

  nuxt.hook('devtools:ready' as never, ((ctx: DevtoolsContext) => {
    context = ctx
    const spec = () => {
      const current = setup()
      const data = overview()
      return buildPanel({
        overview: data,
        listen: commands(),
        webhooks: state.webhooks,
        requests: state.requests,
        accounts: state.accounts,
        connect,
        cli: {
          isInstalled: !!findCli(),
          routes: cliRoutes().map(({ route }) => ({ route, ...cli.listener(route) })),
          events: triggerEvents(),
          lastTrigger: cli.lastTrigger,
        },
        canReplay: entry => !data.readOnly && state.body(entry.key) !== undefined && !!replayRoute(current, entry),
      })
    }

    const updateTools = registerAgentTools(ctx.agent, state, actions, overview)
    const clicks: Record<string, (input: Record<string, unknown>) => unknown> = {
      'replay': ({ key }) => actions.replay(key),
      'load-accounts': ({ api }) => connect.loadAccounts(api),
      'load-account': ({ id }) => connect.loadAccount(id),
      'create-link': ({ id }) => connect.createLink(id),
      'cli-start': ({ route }) => cli.start(route),
      'cli-stop': ({ route }) => cli.stop(route),
      'cli-trigger': input => cli.trigger(input),
    }
    for (const [name, handler] of Object.entries(clicks)) {
      ctx.rpc.register({ name: `nuxt-stripe:${name}`, type: 'action', handler: async (input) => {
        await handler(input ?? {})
      } })
    }
    ctx.viteServer?.middlewares.use(LINK_PATH, connect.openLink)

    const panel = ctx.createJsonRenderer(spec())
    ctx.docks.register({
      id: 'nuxt-stripe',
      title: 'Stripe',
      icon: ICON,
      groupId: 'nuxt',
      category: 'modules',
      type: 'json-render',
      view: panel.view,
    })

    let timer: NodeJS.Timeout | undefined
    let printed: string | undefined
    refresh = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        panel.updateSpec(spec())
        updateTools()

        const { readOnly } = overview()
        if (state.server && server && readOnly && readOnly !== printed) {
          printed = readOnly
          logger.info(`The DevTools can only read Stripe events here and not send any, because ${readOnly}.`)
        }
      }, 200)
      timer.unref()
    }
    refresh()
  }) as never)
}
