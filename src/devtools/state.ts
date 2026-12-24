import type { StripeDevtoolsMessage } from '../runtime/server/devtools'
import { redactSecrets } from '../runtime/utils/secretKey'

type Message<K extends StripeDevtoolsMessage['kind']> = Omit<Extract<StripeDevtoolsMessage, { kind: K }>, 'v' | 'kind'>

export type ServerReport = Message<'config'>
export type WebhookEntry = Omit<Message<'webhook'>, 'body'> & { key: string }
export type RequestEntry = Message<'request'> & { key: string }

const MAX_ENTRIES = 200
const MAX_TEXT = 300
const SEGMENT = /^[\w.-]{0,80}$/

/** Makes a text from the server safe to show and to pass to an agent */
export function redact(text: string): string {
  // Cut before searching, the patterns are slow on a very long text
  const clean = redactSecrets(text.slice(0, 10 * MAX_TEXT))
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer ***')
    .replace(/[^\s"'`,;()[\]<>@/]+(?:@|%40)[^\s"'`,;()[\]<>@/]+/g, '***@***')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]+/g, ' ')
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT - 1)}…` : clean
}

/** A path can contain what somebody wrote into an address of the app. Agents read it, so only ids and names stay */
const cleanPath = (path: string) => path.split('/').map(part => SEGMENT.test(part) ? part : ':id').join('/')

function redactAll<T extends object>(entry: T): T {
  return Object.fromEntries(Object.entries(entry)
    .map(([name, value]) => [name, typeof value === 'string' ? redact(value) : value])) as T
}

/**
 * What the server has reported since Nuxt started. Everything but `body()` is redacted: the panel
 * is a shared state of the DevTools, which every agent can read.
 */
export function createState(onChange: () => void) {
  const webhooks: WebhookEntry[] = []
  const requests: RequestEntry[] = []
  const bodies = new Map<string, string>()
  let count = 0
  let server: ServerReport | undefined

  function push<T extends { key: string }>(list: T[], entry: T) {
    list.unshift(redactAll(entry))
    if (list.length > MAX_ENTRIES) bodies.delete(list.pop()!.key)
  }

  return {
    webhooks,
    requests,
    get server() {
      return server
    },
    /** The signed body of a webhook, unredacted. Only for a replay */
    body: (key: string) => bodies.get(key),
    add(message: StripeDevtoolsMessage) {
      const key = String(++count)
      if (message.kind === 'config') {
        const { v: _v, kind: _kind, ...report } = message
        server = report
      }
      else if (message.kind === 'request') {
        const { v: _v, kind: _kind, ...entry } = message
        push(requests, { ...entry, path: cleanPath(entry.path), key })
      }
      else if (message.kind === 'webhook') {
        const { v: _v, kind: _kind, body, ...entry } = message
        if (body !== undefined) bodies.set(key, body)
        push(webhooks, { ...entry, path: cleanPath(entry.path), key })
      }
      else {
        return
      }
      onChange()
    },
  }
}

export type DevtoolsState = ReturnType<typeof createState>

export type RequestWarning = 'missing account' | 'duplicate'

// Ids of Stripe have a digit or an uppercase letter, resource names do not
const pathTemplate = (path: string) => path.split('/').map((part, index) => index > 1 && /[A-Z\d]/.test(part) ? ':id' : part).join('/')

/** Finds the requests that probably are a mistake. `requests` is ordered from new to old */
export function requestWarnings(requests: readonly RequestEntry[]): Map<string, RequestWarning[]> {
  const withAccount = new Set<string>()
  for (const { method, path, stripeAccount } of requests) {
    if (stripeAccount) withAccount.add(`${method} ${pathTemplate(path)}`)
  }

  const warnings = new Map<string, RequestWarning[]>()
  const last = new Map<string, RequestEntry>()
  for (const request of [...requests].reverse()) {
    const found: RequestWarning[] = []
    if (!request.stripeAccount && withAccount.has(`${request.method} ${pathTemplate(request.path)}`)) found.push('missing account')

    const id = `${request.method} ${request.path} ${request.stripeAccount}`
    const previous = last.get(id)
    // After an error it is a retry of the SDK
    if (previous && previous.status >= 200 && previous.status < 400 && request.at - previous.at <= 1000) found.push('duplicate')
    last.set(id, request)

    if (found.length) warnings.set(request.key, found)
  }
  return warnings
}
