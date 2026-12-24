import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DevtoolsActions } from './actions'
import { redact } from './state'
import type { AccountEntry, DevtoolsState } from './state'

/** Path of the dev server that opens an onboarding link */
export const LINK_PATH = '/__nuxt-stripe/onboarding'

const MAX_LINK_AGE = 5 * 60_000

/** v2 accounts have their own API for links, which `createStripeOnboardingLink` does not use */
export const needsOnboarding = ({ api, state }: AccountEntry) =>
  api === 'v1' && !!state && state.status !== 'rejected' && (state.status === 'restricted' || state.requirements.length > 0)

export function createConnect({ state, actions, appUrl, onChange }: {
  state: DevtoolsState
  actions: Pick<DevtoolsActions, 'request' | 'assertAllowed'>
  /** Where the onboarding sends the person back to */
  appUrl: () => string
  onChange: () => void
}) {
  // By a random id, which is all that the panel gets: agents can read the state of the panel, and
  // whoever has the link can enter identity and bank details
  const links = new Map<string, { account: string, url: string, timer: NodeJS.Timeout }>()
  const busy = new Set<string>()
  let error: string | undefined

  function removeLink(id: string) {
    clearTimeout(links.get(id)?.timer)
    if (links.delete(id)) onChange()
  }

  /** Ignores a second click while the first one waits for Stripe */
  async function once(name: string, run: () => Promise<void>) {
    actions.assertAllowed()
    if (busy.has(name)) return
    busy.add(name)
    error = undefined
    onChange()
    try {
      await run()
    }
    catch (cause) {
      // Not thrown: the DevTools would show it above all tabs, until the next action fails
      error = redact(cause instanceof Error ? cause.message : String(cause))
    }
    finally {
      busy.delete(name)
      onChange()
    }
  }

  function find(id: unknown): AccountEntry {
    const entry = state.accounts.find(entry => entry.id === id)
    if (!entry) throw new Error('This account is not in the list.')
    return entry
  }

  return {
    busy,
    /** Of the last click */
    get error() {
      return error
    },

    /** The local path to the link of an account */
    linkOf(account: string): string | undefined {
      const id = [...links].find(([, link]) => link.account === account)?.[0]
      return id && `${LINK_PATH}/${id}`
    },

    loadAccounts: (api: unknown) => once(`accounts ${api}`, async () => {
      if (api !== 'v1' && api !== 'v2') throw new Error('`api` has to be v1 or v2.')
      const { accounts = [] } = await actions.request({ kind: 'accounts', api })
      for (const account of accounts) state.addAccount(account)
      if (!accounts.length) throw new Error(`Stripe has no ${api} accounts for this key.`)
    }),

    loadAccount: (id: unknown) => once(`account ${id}`, async () => {
      const { api, id: account } = find(id)
      for (const report of (await actions.request({ kind: 'accounts', api, account })).accounts ?? []) state.addAccount(report)
    }),

    createLink: (id: unknown) => once(`link ${id}`, async () => {
      const entry = find(id)
      if (!needsOnboarding(entry)) throw new Error('This account needs no onboarding link. Load its state first.')
      const { link } = await actions.request({ kind: 'onboarding', account: entry.id, url: appUrl() })
      if (!link) return
      for (const [key, { account }] of links) if (account === entry.id) removeLink(key)
      const key = randomUUID()
      const timer = setTimeout(removeLink, Math.min(link.expiresAt - Date.now(), MAX_LINK_AGE), key)
      timer.unref()
      links.set(key, { account: entry.id, url: link.url, timer })
    }),

    /** Sends the browser to the link. It works once, like the link itself */
    openLink(req: Pick<IncomingMessage, 'url' | 'method' | 'headers'>, res: Pick<ServerResponse, 'writeHead' | 'end'>): void {
      const id = req.url?.split('/').at(-1) ?? ''
      const link = links.get(id)
      const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-type': 'text/plain' }
      // Only when somebody opens it in a browser, not for a tool that reads the address
      if (!link || req.method !== 'GET' || req.headers['sec-fetch-dest'] !== 'document') {
        res.writeHead(404, headers).end('This link was already used or is too old. Create a new one in the Nuxt DevTools.')
        return
      }
      removeLink(id)
      res.writeHead(302, { ...headers, location: link.url }).end()
    },
  }
}

export type Connect = ReturnType<typeof createConnect>
