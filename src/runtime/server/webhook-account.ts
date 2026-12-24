import type { StripeWebhookEvent } from '../types'
import { isAccountId } from '../utils/keys'

export type StripeWebhookAccount = { account: string } | { none: true } | { unresolved: string }

/** `unresolved`: the event belongs to an account that cannot be read, with the reason for the log */
export function webhookAccount(event: StripeWebhookEvent): StripeWebhookAccount {
  const { type, account, context, related_object: related } = event as {
    type: string
    account?: unknown
    context?: unknown
    related_object?: { type?: unknown, id?: unknown, url?: unknown } | null
  }

  if (account != null) return resolve(account, 'account')
  // `org_1/acct_1`: the last part is the account the event belongs to. A StripeContext has the same text
  if (context != null) return resolve(String(context).split('/').at(-1), 'context')
  if (related?.type === 'v2.core.account') return resolve(related.id, 'related_object.id')
  if (type.startsWith('v2.core.account_person.')) {
    return resolve(/^\/v2\/core\/accounts\/([^/]+)\/persons\//.exec(String(related?.url))?.[1], 'related_object.url')
  }
  if (type.startsWith('v2.core.account')) return { unresolved: `${type} does not name its account` }
  return { none: true }
}

function resolve(value: unknown, field: string): StripeWebhookAccount {
  return isAccountId(value) ? { account: value } : { unresolved: `${field} has no account id` }
}
