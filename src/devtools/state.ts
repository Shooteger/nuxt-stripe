import type { StripeDevtoolsMessage } from '../runtime/server/devtools'
import type { StripeAccountApi, StripeAccountReport } from '../runtime/server/devtools-accounts'
import { isAccountId } from '../runtime/utils/keys'
import { redactSecrets } from '../runtime/utils/secretKey'

type Message<K extends StripeDevtoolsMessage['kind']> = Omit<Extract<StripeDevtoolsMessage, { kind: K }>, 'v' | 'kind'>

export type ServerReport = Message<'config'>
export type WebhookEntry = Omit<Message<'webhook'>, 'body'> & { key: string }
export type RequestEntry = Message<'request'> & { key: string }

export interface AccountEntry {
  id: string
  /** `v1` until something shows that it is a v2 account */
  api: StripeAccountApi
  /** By the app, not by the DevTools */
  lastUse?: { at: number, by: string }
  /** As Stripe reported it, `at` is the time of the answer */
  state?: StripeAccountReport['state'] & { at: number }
}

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
  const accounts: AccountEntry[] = []
  const bodies = new Map<string, string>()
  let count = 0
  let server: ServerReport | undefined

  function push<T extends { key: string }>(list: T[], entry: T) {
    list.unshift(redactAll(entry))
    if (list.length > MAX_ENTRIES) bodies.delete(list.pop()!.key)
  }

  function useAccount(account: string | undefined, isV2: boolean, by: string, at: number, hasChanged = false) {
    // A request can name the organization in front: `org_1/acct_1`
    const id = account?.split('/').at(-1)
    if (!isAccountId(id) || id.length > 80) return
    const index = accounts.findIndex(entry => entry.id === id)
    const entry = index < 0 ? { id, api: 'v1' as const } : accounts.splice(index, 1)[0]!
    accounts.unshift({ ...entry, ...isV2 && { api: 'v2' }, ...hasChanged && { state: undefined }, lastUse: { at, by } })
    accounts.length = Math.min(accounts.length, MAX_ENTRIES)
  }

  return {
    webhooks,
    requests,
    /** The connected accounts this dev server has seen, the last used or loaded one first */
    accounts,
    /** What Stripe answered. A known account keeps its place, so nothing moves away from the mouse */
    addAccounts(reports: StripeAccountReport[]) {
      const added: AccountEntry[] = []
      for (const { id, api, state } of reports) {
        const index = accounts.findIndex(entry => entry.id === id)
        const entry = { ...accounts[index], id, api, ...state && { state: { ...state, at: Date.now() } } }
        if (index >= 0) accounts[index] = entry
        else added.push(entry)
      }
      accounts.unshift(...added)
      accounts.length = Math.min(accounts.length, MAX_ENTRIES)
      onChange()
    },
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
        const { method, path, devtools } = requests[0]!
        const [, version, named] = /^\/(v1|v2\/core)\/accounts\/(acct_\w+)/.exec(path) ?? []
        if (!devtools) useAccount(entry.stripeAccount ?? named, !entry.stripeAccount && version === 'v2/core', `${method} ${path}`, entry.at)
      }
      else if (message.kind === 'webhook') {
        const { v: _v, kind: _kind, body, ...entry } = message
        if (body !== undefined) bodies.set(key, body)
        push(webhooks, { ...entry, path: cleanPath(entry.path), key })
        const [isAboutAccount, v2] = /^(v2\.core\.)?account[.[]/.exec(entry.type ?? '') ?? []
        useAccount(entry.account, !!v2, `webhook ${webhooks[0]!.type}`, entry.at, !!isAboutAccount)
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
export function requestWarnings(all: readonly RequestEntry[]): Map<string, RequestWarning[]> {
  const requests = all.filter(({ devtools }) => !devtools)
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
