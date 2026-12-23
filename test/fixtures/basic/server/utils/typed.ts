// Type-level consumer check, run by `nuxi typecheck test/fixtures/basic` (pnpm test:types).
// Mirrors how apps use the exported types: ServerStripe as instance type *and* as namespace.
import type { H3Event } from 'h3'
import type { ServerStripe } from '@shooteger/nuxt-stripe'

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

export function cachedOnContext(event: H3Event): ServerStripe | undefined {
  return event.context._stripe
}
