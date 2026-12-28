// Type-level consumer check, run by `nuxi typecheck test/fixtures/basic` (pnpm test:types).
// Mirrors how apps use the exported types: ServerStripe as instance type *and* as namespace.
import type { H3Event } from 'h3'
import type { ServerStripe } from '@shooteger/nuxt-stripe'
import { useServerHooks } from 'nuxt/server'
import type { StripeWebhookHandlers } from '#stripe/server'

export function accountIsLive(account: ServerStripe.Account): boolean {
  return account.charges_enabled && account.payouts_enabled
}

export function listPayoutTransactions(event: H3Event, payout: string) {
  const stripe: ServerStripe = useServerStripe(event)
  const params: ServerStripe.BalanceTransactionListParams = { payout, limit: 100 }
  return stripe.balanceTransactions.list(params)
}

export function handleEvent(stripeEvent: ServerStripe.Event): string | null {
  if (stripeEvent.type === 'account.updated') {
    return (stripeEvent.data.object as ServerStripe.Account).id
  }
  return null
}

// An event typed by another h3 version (a second copy in the project) is accepted too
export function fromForeignEvent(event: { context: { tenant?: string }, req: Request }): ServerStripe {
  return useServerStripe(event)
}

// The hooks of the module are typed for Nitro 2 and for `useServerHooks()` of Nuxt
export const typedHooks = defineNitroPlugin((nitro) => {
  nitro.hooks.hook('stripe:webhook:error', ({ outcome, code, account }) => {
    const text: string = `${outcome} ${code} ${account}`
    console.error(text)
  })
  // @ts-expect-error the payload has no such field
  nitro.hooks.hook('stripe:request', ({ secret }) => secret)
  useServerHooks().hook('stripe:client', ({ stripeAccount }) => void stripeAccount?.length)
})

// A handler in its own file can pass the event on to helpers of the app
export const onAccountUpdated: StripeWebhookHandlers['account.updated'] = (stripeEvent, { event }) =>
  listPayoutTransactions(event, stripeEvent.data.object.id)

export const webhook = defineStripeWebhook({
  secrets: ['connect'],
  on: {
    'account.updated': onAccountUpdated,
    // @ts-expect-error a thin event has no `data.object`
    'v2.core.account.updated': stripeEvent => stripeEvent.data.object,
    // @ts-expect-error a misspelled event name
    'acount.updated': () => {},
  },
})

export function scoped(event: H3Event, account: string | undefined): ServerStripe {
  // @ts-expect-error an account that may be missing must not end up as the platform account
  void (() => useServerStripe(event, { stripeAccount: account }))
  // @ts-expect-error `undefined` is not the same as no argument
  void (() => createServerStripe(undefined))
  return useServerStripe(event, { stripeAccount: account ?? 'acct_1' })
}
