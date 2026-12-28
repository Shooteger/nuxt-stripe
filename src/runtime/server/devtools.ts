import type { AsyncLocalStorage } from 'node:async_hooks'
import type { BroadcastChannel } from 'node:worker_threads'
import Stripe from 'stripe'
import type { StripeErrorCode } from '../errors'
import type { StripeRequestHook, StripeWebhookHook } from '../types'
import { isWebhookSecret, isWrongSecretKey, keyMode } from '../utils/keys'
import { redactSecrets } from '../utils/secretKey'
import type { ServerAdapter } from './adapter'
import { onboardingLink } from './connect'
import { devtoolsSink } from './core'
import type { DevtoolsListen, DevtoolsSink } from './core'
import { readAccounts } from './devtools-accounts'
import type { StripeAccountApi, StripeAccountReport } from './devtools-accounts'

/** Server to DevTools. Core code sends `request` and `webhook` through the function under SINK */
export type StripeDevtoolsMessage =
  | {
    v: 1
    kind: 'config'
    at: number
    mode: 'test' | 'live' | 'unknown' | 'none'
    /** Checked here: the masked key does not show the text around it */
    isWrongKey: boolean
    /** Names of the webhook secrets that can be used */
    secretNames: string[]
    /** Prefix and last four characters */
    maskedKeys: { secret?: string, publishable?: string }
    stripeVersion: string
    apiVersion: string
  }
  // `devtools`: made for the panel, not by the app
  | { v: 1, kind: 'request', at: number, devtools?: true } & StripeRequestHook
  | { v: 1, kind: 'webhook', at: number, path: string, replay: boolean, thin: boolean, code?: StripeErrorCode, error?: string, body?: string } & StripeWebhookHook
  // No headers = refused
  | { v: 1, kind: 'signed', id: string, headers?: Record<string, string> }
  // Never shown or stored: `key` and `link` are secret
  | { v: 1, kind: 'answer', id: string, error?: string, key?: string, accounts?: StripeAccountReport[], link?: { url: string, expiresAt: number } }

export type StripeDevtoolsSignRequest = { v: 1, kind: 'sign', id: string, body: string, source?: string }

/** DevTools to server */
export type StripeDevtoolsRequest =
  | StripeDevtoolsSignRequest
  /** The key for the Stripe CLI */
  | { v: 1, kind: 'key', id: string }
  /** The signing secrets of all running `stripe listen` processes, an empty list when none is left */
  | { v: 1, kind: 'listen', secrets: string[] }
  | { v: 1, kind: 'accounts', id: string, api: StripeAccountApi, account?: string }
  | { v: 1, kind: 'onboarding', id: string, account: string, url: string }

const SINK = Symbol.for('@shooteger/nuxt-stripe:devtools')

interface StripeConfig {
  secretKey?: string
  options?: { apiVersion?: string }
  webhookSecrets?: Record<string, string>
}

function maskKey(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const key = value.trim()
  const prefix = /^(?:pk|sk|rk|whsec)_(?:org_)?(?:(?:test|live)_)?/.exec(key)?.[0] ?? ''
  // The last characters of a short value would be most of it
  return `${prefix}…${key.length - prefix.length >= 16 ? key.slice(-4) : ''}`
}

/** Connects the dev server with the DevTools panel. Only registered in development */
export async function setupDevtoolsChannel(adapter: ServerAdapter): Promise<void> {
  const name = typeof process === 'undefined' ? undefined : process.env?.__NUXT_STRIPE_DEVTOOLS__
  if (!name) return

  let channel: BroadcastChannel
  let ownCall: AsyncLocalStorage<true>
  try {
    const threads = await import('node:worker_threads')
    const hooks = await import('node:async_hooks')
    channel = new threads.BroadcastChannel(name)
    ownCall = new hooks.AsyncLocalStorage()
  }
  catch {
    // The dev server does not run on Node.js
    return
  }
  channel.unref()

  let isClosed = false
  function send(message: StripeDevtoolsMessage) {
    if (!isClosed) channel.postMessage(message)
  }
  function close() {
    isClosed = true
    channel.close()
  }

  // Nitro applies the env variables when the server runs, so only this side knows the real keys
  function read() {
    const { stripe, public: publicConfig } = adapter.config() as { stripe?: StripeConfig, public?: { stripe?: { publishableKey?: string } } }
    const secrets = Object.entries(stripe?.webhookSecrets ?? {})
      .filter(([, secret]) => isWebhookSecret(secret))
      .map(([source, secret]) => [source, secret.trim()] as const)
    return {
      mode: stripe?.secretKey?.trim() ? keyMode(stripe.secretKey) ?? 'unknown' : 'none',
      secrets,
      secretKey: stripe?.secretKey,
      publishableKey: publicConfig?.stripe?.publishableKey,
      apiVersion: stripe?.options?.apiVersion ?? Stripe.API_VERSION,
    } as const
  }

  async function sign(body: string, source?: string): Promise<Record<string, string> | undefined> {
    const { mode, secrets } = read()
    if (mode !== 'test' || JSON.parse(body).livemode !== false) return undefined

    const own = secrets.filter(([name]) => source === undefined || name === source).map(([, secret]) => secret)
    const timestamp = Math.floor(Date.now() / 1000)
    // The secret of the CLI has no name, so with it a stored event could get another source
    const signatures = await Promise.all((source && own.length ? own : [...own, ...listenSecrets])
      .map(async (secret) => {
        const header = await Stripe.webhooks.generateTestHeaderStringAsync({ payload: body, secret, timestamp })
        return header.slice(header.indexOf('v1='))
      }))
    return signatures.length ? { 'stripe-signature': `t=${timestamp},${signatures.join(',')}` } : undefined
  }

  /** Only with a test key. The errors of Stripe can contain a part of the key */
  async function answer(message: Exclude<StripeDevtoolsRequest, { kind: 'sign' | 'listen' }>): Promise<void> {
    const { mode, secretKey } = read()
    const reply = (fields: object) => send({ v: 1, kind: 'answer', id: message.id, ...fields })
    if (mode !== 'test') return reply({ error: 'The server does not use a test key.' })
    try {
      if (message.kind === 'key') return reply({ key: secretKey!.trim() })
      if (message.kind === 'accounts') return reply({ accounts: await ownCall.run(true, () => readAccounts(adapter, message.api, message.account)) })
      const { account, url } = message
      const link = await ownCall.run(true, () => onboardingLink(adapter, undefined, { account, returnUrl: url, refreshUrl: url }))
      reply({ link: { url: link.url, expiresAt: link.expiresAt.getTime() } })
    }
    catch (error) {
      reply({ error: redactSecrets(error instanceof Error ? error.message : String(error)) })
    }
  }

  let listenSecrets: string[] = []

  channel.onmessage = async (event) => {
    const message = (event as { data: StripeDevtoolsRequest }).data
    if (message.kind === 'listen') {
      listenSecrets = message.secrets
    }
    else if (message.kind === 'sign') {
      const headers = await sign(message.body, message.source).catch(() => undefined)
      send({ v: 1, kind: 'signed', id: message.id, headers })
    }
    else if (['key', 'accounts', 'onboarding'].includes(message.kind)) {
      await answer(message)
    }
  }

  const listen: DevtoolsListen = {
    secrets: () => read().mode === 'test' ? listenSecrets : [],
    source({ account, context }, names) {
      const source = account || context ? 'connect' : 'platform'
      return names.includes(source) ? source : names[0]!
    },
  }

  const sink = (message: StripeDevtoolsMessage) => {
    // Bodies and error texts can contain personal data, real ones stay in this process. An invalid
    // delivery has no body either: anybody can send one
    if (message.kind === 'webhook' && (message.outcome === 'invalid' || read().mode !== 'test')) {
      const { body: _body, error: _error, ...rest } = message
      send(rest)
    }
    else if (message.kind === 'request' && ownCall.getStore()) {
      send({ ...message, devtools: true })
    }
    else {
      send(message)
    }
  }
  // Nuxt 5 starts the server again in the same process. The old one would answer every question too
  devtoolsSink()?.close?.()
  ;(globalThis as Record<symbol, unknown>)[SINK] = Object.assign(sink, { listen, close }) as DevtoolsSink

  const { mode, secrets, secretKey, publishableKey, apiVersion } = read()
  send({
    v: 1,
    kind: 'config',
    at: Date.now(),
    mode,
    isWrongKey: isWrongSecretKey(secretKey),
    secretNames: secrets.map(([source]) => source),
    maskedKeys: { secret: maskKey(secretKey), publishable: maskKey(publishableKey) },
    stripeVersion: Stripe.PACKAGE_VERSION,
    apiVersion,
  })
}
