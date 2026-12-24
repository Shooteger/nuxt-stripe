import type { BroadcastChannel } from 'node:worker_threads'
import Stripe from 'stripe'
import type { StripeErrorCode } from '../errors'
import type { StripeRequestHook, StripeWebhookHook } from '../types'
import { isWebhookSecret, isWrongSecretKey, keyMode } from '../utils/keys'
import type { ServerAdapter } from './adapter'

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
  | { v: 1, kind: 'request', at: number } & StripeRequestHook
  | { v: 1, kind: 'webhook', at: number, path: string, replay: boolean, thin: boolean, code?: StripeErrorCode, error?: string, body?: string } & StripeWebhookHook
  // No headers = refused
  | { v: 1, kind: 'signed', id: string, headers?: Record<string, string> }

/** DevTools to server */
export type StripeDevtoolsSignRequest = { v: 1, kind: 'sign', id: string, body: string, source?: string }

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
  try {
    const threads = await import('node:worker_threads')
    channel = new threads.BroadcastChannel(name)
  }
  catch {
    // The dev server does not run on Node.js
    return
  }
  channel.unref()

  const send = (message: StripeDevtoolsMessage) => channel.postMessage(message)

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

    const timestamp = Math.floor(Date.now() / 1000)
    const signatures = await Promise.all(secrets
      .filter(([name]) => source === undefined || name === source)
      .map(async ([, secret]) => {
        const header = await Stripe.webhooks.generateTestHeaderStringAsync({ payload: body, secret, timestamp })
        return header.slice(header.indexOf('v1='))
      }))
    return signatures.length ? { 'stripe-signature': `t=${timestamp},${signatures.join(',')}` } : undefined
  }

  channel.onmessage = async (event) => {
    const message = (event as { data: StripeDevtoolsSignRequest }).data
    if (message.kind !== 'sign') return
    const headers = await sign(message.body, message.source).catch(() => undefined)
    send({ v: 1, kind: 'signed', id: message.id, headers })
  }

  ;(globalThis as Record<symbol, unknown>)[SINK] = (message: StripeDevtoolsMessage) => {
    // Bodies and error texts can contain personal data, real ones stay in this process. An invalid
    // delivery has no body either: anybody can send one
    if (message.kind === 'webhook' && (message.outcome === 'invalid' || read().mode !== 'test')) {
      const { body: _body, error: _error, ...rest } = message
      send(rest)
    }
    else {
      send(message)
    }
  }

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
