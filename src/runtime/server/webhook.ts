import type Stripe from 'stripe'
import { describeCause, formatStripeMessage, NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'
import type {
  StripeEventClaim,
  StripeEventStore,
  StripeRequestEvent,
  StripeWebhookContext,
  StripeWebhookErrorHook,
  StripeWebhookEvent,
  StripeWebhookHook,
  StripeWebhookOptions,
  StripeWebhookOutcome,
} from '../types'
import { isWebhookSecret, keyMode } from '../utils/keys'
import { redactSecrets } from '../utils/secretKey'
import type { ServerAdapter } from './adapter'
import { accountClient, platformClient, stripeConfig } from './client'
import { devtoolsSink, logRarely } from './core'
import type { PrivateStripeConfig } from './core'
import { webhookAccount } from './webhook-account'
import type { StripeWebhookAccount } from './webhook-account'

const MAX_BODY_BYTES = 2 * 1024 * 1024
// Always passed: versions of the SDK before 22.6 do not check the age when it is left out
const TOLERANCE_SECONDS = 300

// Not `instanceof`: Nuxt 5 can bundle this file twice
const RETRY = Symbol.for('@shooteger/nuxt-stripe:retry')

/** Throw the result in a webhook handler: Stripe gets a 409 and delivers the event again later */
export function retryLater(reason = 'The event cannot be handled yet'): Error {
  return Object.assign(new Error(reason), { [RETRY]: true })
}

function isRetry(error: unknown): error is Error {
  return (error as { [RETRY]?: boolean } | null | undefined)?.[RETRY] === true
}

/** The checked part of an event, the same in both formats */
interface Envelope {
  object: 'event' | 'v2.core.event'
  id: string
  type: string
  livemode: boolean
  account?: unknown
  context?: unknown
}

type VerifiedDelivery = Pick<StripeWebhookHook, 'id' | 'type' | 'account' | 'source' | 'livemode'>

interface Delivery {
  /** Path of the request without the query */
  path: string
  /** Empty until the event is verified */
  event?: VerifiedDelivery
  thin: boolean
  body?: string
  replay: boolean
}

interface Result {
  outcome: StripeWebhookOutcome
  status: number
  code?: StripeErrorCode
  error?: unknown
}

const failed = (code: StripeErrorCode, error: unknown): Result => ({ outcome: 'failed', status: 500, code, error })

// The errors of this module that the sender causes. All others are a mistake in the app: 500
const INVALID: { [code in StripeErrorCode]?: number } = {
  NUXT_STRIPE_E011: 400,
  NUXT_STRIPE_E012: 400,
  NUXT_STRIPE_E018: 413,
}

export async function handleStripeWebhook<E extends StripeRequestEvent>(
  adapter: ServerAdapter<E>,
  options: StripeWebhookOptions<E>,
  event: E,
): Promise<Response> {
  const start = Date.now()
  const path = adapter.path(event)
  const header = adapter.header(event, 'stripe-signature')
  if (!header || !/(?:^|,)t=\d/.test(header) || !/(?:^|,)v1=/.test(header)) {
    logRarely('warn', 'NUXT_STRIPE_E011', logPath(path), formatStripeMessage('NUXT_STRIPE_E011', { route: logPath(path) }))
    return respond({ outcome: 'invalid', status: 400, code: 'NUXT_STRIPE_E011' })
  }

  const delivery: Delivery = { path, thin: false, replay: false }
  let result: Result
  try {
    result = await handleDelivery(adapter, options, event, header, delivery)
  }
  catch (error) {
    if (!(error instanceof NuxtStripeError)) throw error
    const status = INVALID[error.code]
    result = status ? { outcome: 'invalid', status, code: error.code, error } : failed(error.code, error)
    if (status) delete delivery.event
  }
  logResult(result, delivery)

  const { outcome, status, code, error } = result
  const payload: StripeWebhookHook = {
    path,
    id: undefined,
    type: undefined,
    account: undefined,
    source: undefined,
    livemode: undefined,
    ...delivery.event,
    outcome,
    status,
    duration: Date.now() - start,
  }
  if (code) await adapter.callHook('stripe:webhook:error', { ...payload, error, code } satisfies StripeWebhookErrorHook)
  await adapter.callHook('stripe:webhook', payload)
  reportToDevtools(adapter, event, delivery, payload, result)

  return respond(result)
}

async function handleDelivery<E extends StripeRequestEvent>(
  adapter: ServerAdapter<E>,
  options: StripeWebhookOptions<E>,
  event: E,
  header: string,
  delivery: Delivery,
): Promise<Result> {
  const config = stripeConfig(adapter, event)
  const secrets = usableSecrets(config, options.secrets)
  const platform = platformClient(adapter, event)

  const body = await adapter.rawBody(event, MAX_BODY_BYTES)
  if (body === 'too-large') throw new NuxtStripeError('NUXT_STRIPE_E018')
  if (!body?.byteLength) throw new NuxtStripeError('NUXT_STRIPE_E011')
  // Decoded once: the text that is verified is the text that is parsed
  const text = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(body)

  const secret = await matchingSecret(platform, text, header, secrets)
  if (!secret) throw new NuxtStripeError('NUXT_STRIPE_E011')

  const envelope = parseEnvelope(text)
  const { id, type, livemode } = envelope
  const owner = webhookAccount(envelope as unknown as StripeWebhookEvent)
  const account = 'account' in owner ? owner.account : undefined
  let source = secret.name
  if (import.meta.dev && !source) source = listenSource(envelope, config, options.secrets)
  delivery.event = { id, type, account, source, livemode }
  delivery.thin = envelope.object === 'v2.core.event'
  const stripeEvent = delivery.thin ? await parseThinEvent(platform, text, header, secret.value) : envelope
  delivery.body = text

  const mode = keyMode(config.secretKey)
  if (mode && (mode === 'live') !== livemode) {
    logRarely('warn', 'NUXT_STRIPE_E013', logPath(delivery.path), formatStripeMessage('NUXT_STRIPE_E013', eventDetails(delivery)))
    return { outcome: 'skipped', status: 200 }
  }

  const handlers = options.on as Record<string, (event: unknown, context: StripeWebhookContext<E>) => unknown>
  if (!Object.hasOwn(handlers, type) || typeof handlers[type] !== 'function') return { outcome: 'unhandled', status: 200 }

  // The DevTools send a stored event again, on purpose
  delivery.replay = mode === 'test' && !!devtoolsSink() && adapter.header(event, 'x-nuxt-stripe-replay') === '1'

  const claim: StripeEventClaim = {
    key: `${source}:${id}${delivery.thin ? ':thin' : ''}`,
    token: crypto.randomUUID(),
    id,
    type,
    account,
    source,
    livemode,
    payload: text,
  }
  let store: StripeEventStore | undefined
  if (options.store && !delivery.replay) {
    try {
      store = typeof options.store === 'function' ? await options.store(event) : options.store
      const answer = await store.claim(claim)
      if (answer === 'done') return { outcome: 'duplicate', status: 200 }
      if (answer === 'busy') return { outcome: 'busy', status: 409 }
      if (answer !== 'run') throw new TypeError('`claim` of the event store has to return \'run\', \'done\' or \'busy\'')
    }
    catch (error) {
      return failed('NUXT_STRIPE_E014', error)
    }
  }

  try {
    await handlers[type](stripeEvent, createContext(adapter, event, platform, owner, source, livemode))
  }
  catch (error) {
    try {
      await store?.release(claim, error)
    }
    catch (releaseError) {
      logFailure('NUXT_STRIPE_E014', releaseError, delivery)
    }
    if (!isRetry(error)) return failed('NUXT_STRIPE_E015', error)
    console.info(`[@shooteger/nuxt-stripe] ${type} ${id} is delivered again later: ${redactSecrets(error.message)}`)
    return { outcome: 'retry', status: 409 }
  }

  try {
    await store?.complete(claim)
  }
  catch (error) {
    // No `release`: the handler has done its work. The event runs again when the lease has ended
    return failed('NUXT_STRIPE_E014', error)
  }
  return { outcome: 'handled', status: 200 }
}

interface NamedSecret {
  name: string
  value: string
}

const configuredNames = ({ webhookSecrets = {} }: PrivateStripeConfig) =>
  Object.keys(webhookSecrets).filter(name => String(webhookSecrets[name] ?? '').trim())

/** The name that the event would have in production, where each endpoint has its own secret */
function listenSource(event: Envelope, config: PrivateStripeConfig, names: readonly string[] = configuredNames(config)): string {
  return devtoolsSink()!.listen!.source(event, names.length ? names : ['platform', 'connect'])
}

const UNUSABLE = 'empty or not a signing secret'
const warnedSecrets = new Set<string>()

/**
 * The secrets a route accepts. Only what looks like one: a placeholder in the environment is known to
 * everybody, and some versions of the SDK accept a signature that was made with an empty secret. No
 * secret is an error, never "accept everything".
 */
function usableSecrets(config: PrivateStripeConfig, names: readonly string[] | undefined): NamedSecret[] {
  const { webhookSecrets = {} } = config
  const missing = names?.filter(name => !Object.hasOwn(webhookSecrets, name))
  if (missing?.length) throw new NuxtStripeError('NUXT_STRIPE_E010', { 'not in `webhookSecrets`': missing.join(', ') })

  const accepted = names ?? configuredNames(config)
  const secrets: NamedSecret[] = []
  const unusable: string[] = []
  for (const name of accepted) {
    const secret = webhookSecrets[name]
    if (isWebhookSecret(secret)) secrets.push({ name, value: secret.trim() })
    else unusable.push(name)
  }
  if (!names && secrets.length > 1) throw new NuxtStripeError('NUXT_STRIPE_E010', { 'more than one is set': secrets.map(({ name }) => name).join(', ') })
  if (import.meta.dev) {
    // While `stripe listen` runs in the DevTools, the developer does not have to set one. It has no name
    const listenSecrets = devtoolsSink()?.listen?.secrets() ?? []
    if (listenSecrets.length) return [...listenSecrets.map(value => ({ name: '', value })), ...secrets]
  }
  if (!secrets.length) throw new NuxtStripeError('NUXT_STRIPE_E010', unusable.length ? { [UNUSABLE]: unusable.join(', ') } : undefined)

  for (const name of unusable) {
    if (warnedSecrets.has(name)) continue
    warnedSecrets.add(name)
    console.warn(formatStripeMessage('NUXT_STRIPE_E010', { [UNUSABLE]: name }))
  }
  return secrets
}

async function matchingSecret(platform: Stripe, body: string, header: string, secrets: NamedSecret[]): Promise<NamedSecret | undefined> {
  for (const secret of secrets) {
    try {
      await platform.webhooks.signature!.verifyHeaderAsync(body, header, secret.value, TOLERANCE_SECONDS)
      return secret
    }
    catch {
      // Not logged: the error carries the body
    }
  }
}

function parseEnvelope(body: string): Envelope {
  let event: Partial<Envelope> | null
  try {
    event = JSON.parse(body)
  }
  catch {
    throw new NuxtStripeError('NUXT_STRIPE_E012')
  }
  const isEvent = (event?.object === 'event' || event?.object === 'v2.core.event')
    && typeof event.id === 'string' && /^evt_\w{1,250}$/.test(event.id)
    && typeof event.type === 'string' && /^[\w.[\]]{1,200}$/.test(event.type)
    && typeof event.livemode === 'boolean'
  if (!isEvent) throw new NuxtStripeError('NUXT_STRIPE_E012')
  return event as Envelope
}

/** Adds `fetchEvent()` and `fetchRelatedObject()`. The age is already checked, so no tolerance here */
async function parseThinEvent(platform: Stripe, body: string, header: string, secret: string): Promise<Stripe.V2.Core.EventNotification> {
  // Versions before 22.0.2 only have the synchronous function
  const parse = (platform.parseEventNotificationAsync ?? platform.parseEventNotification) as Stripe['parseEventNotificationAsync']
  try {
    return await parse.call(platform, body, header, secret, 0)
  }
  catch (error) {
    if (/synchronous context/.test(String((error as Error | undefined)?.message))) throw new NuxtStripeError('NUXT_STRIPE_E017', undefined, { cause: error })
    throw new NuxtStripeError('NUXT_STRIPE_E012')
  }
}

function createContext<E extends StripeRequestEvent>(
  adapter: ServerAdapter<E>,
  event: E,
  platform: Stripe,
  owner: StripeWebhookAccount,
  source: string,
  livemode: boolean,
): StripeWebhookContext<E> {
  let stripe = 'none' in owner ? platform : undefined
  return {
    account: 'account' in owner ? owner.account : undefined,
    source,
    platform,
    livemode,
    event,
    get stripe() {
      if ('unresolved' in owner) throw new NuxtStripeError('NUXT_STRIPE_E016', { reason: owner.unresolved })
      return stripe ??= accountClient(adapter, event, (owner as { account: string }).account)
    },
  }
}

/** The sender chooses the path, and some platforms decode it: no line breaks in the log, and not too long */
const logPath = (path: string) => path.replace(/[^\x21-\x7E]/g, '?').slice(0, 200)

function eventDetails({ event, path }: Delivery): Record<string, string> {
  return Object.fromEntries(Object.entries({ event: event?.id, type: event?.type, account: event?.account, route: logPath(path) })
    .filter((entry): entry is [string, string] => entry[1] !== undefined))
}

function logFailure(code: StripeErrorCode, error: unknown, delivery: Delivery): void {
  console.error(`${formatStripeMessage(code, eventDetails(delivery))}\n${describeCause(error)}`)
}

function logResult({ outcome, code, error }: Result, delivery: Delivery): void {
  if (!code) return
  // The errors of this module can be caused by anybody who sends requests to the route
  if (error instanceof NuxtStripeError && error.code === code) {
    const route = logPath(delivery.path)
    const message = `${error.message} (route: ${route})`
    logRarely(outcome === 'invalid' ? 'warn' : 'error', code, route, error.cause ? `${message}\n${describeCause(error.cause)}` : message)
  }
  else {
    logFailure(code, error, delivery)
  }
}

function reportToDevtools<E extends StripeRequestEvent>(adapter: ServerAdapter<E>, event: E, delivery: Delivery, payload: StripeWebhookHook, { code, error }: Result): void {
  const send = devtoolsSink()
  if (!send) return
  const isTestKey = keyMode(stripeConfig(adapter, event).secretKey) === 'test'
  send({
    v: 1,
    kind: 'webhook',
    at: Date.now(),
    replay: delivery.replay,
    thin: delivery.thin,
    ...payload,
    code,
    error: isTestKey && code ? redactSecrets(error instanceof Error ? error.message : String(error)) : undefined,
    body: isTestKey && payload.outcome !== 'invalid' ? delivery.body : undefined,
  })
}

function respond({ status, code }: Result): Response {
  return Response.json(
    { received: status === 200, ...(code && { code }) },
    // The rest of a body that is too large is not read, so the connection cannot be used again
    { status, headers: status === 413 ? { connection: 'close' } : {} },
  )
}
