import type { StripeWebhookEvent, StripeWebhookEventType } from '../runtime/types'

export interface MockStripeEventOptions {
  /** The connected account. Snapshot events carry it as `account`, thin events as `context` */
  account?: string
  /** Merged into `data.object`. For thin events this is `related_object` */
  object?: Record<string, unknown>
  id?: string
  livemode?: boolean
  /** Snapshot events only, becomes `data.previous_attributes` */
  previousAttributes?: Record<string, unknown>
}

/** Event types whose object has another name than the type without its last segment */
const OBJECT_NAMES: Record<string, string> = {
  'account.application': 'application',
  'account.external_account': 'bank_account',
  'application_fee.refund': 'fee_refund',
  'billing.alert': 'billing.alert_triggered',
  'charge.dispute': 'dispute',
  'charge.refund': 'refund',
  'customer.discount': 'discount',
  'customer.source': 'card',
  'customer.subscription': 'subscription',
  'customer.tax_id': 'tax_id',
  'sigma.scheduled_query_run': 'scheduled_query_run',
  'source.transaction': 'source_transaction',
}

const randomId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`

function objectName(type: string) {
  const name = type.slice(0, type.lastIndexOf('.'))
  return OBJECT_NAMES[name] ?? name.replace(/^issuing_/, 'issuing.')
}

/**
 * An event with the envelope of a real one, as Stripe sends it. It is not a full Stripe object:
 * `data.object` only has an id, a name and your fields, and thin events have no `fetch…` methods.
 */
export function mockStripeEvent<T extends StripeWebhookEventType>(type: T, options: MockStripeEventOptions = {}): StripeWebhookEvent<T> {
  const { account, object, livemode = false, id = randomId('evt'), previousAttributes } = options
  const now = new Date()

  if (/^v[12]\./.test(type)) {
    return {
      id,
      object: 'v2.core.event',
      type,
      created: now.toISOString(),
      livemode,
      context: account,
      related_object: object ?? null,
    } as unknown as StripeWebhookEvent<T>
  }

  const name = objectName(type)
  return {
    id,
    object: 'event',
    type,
    account,
    api_version: null,
    created: Math.floor(now.getTime() / 1000),
    livemode,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      // The object of `account.updated` is the connected account itself
      object: { id: name === 'account' && account ? account : randomId(name.replaceAll('.', '_')), object: name, ...object },
      previous_attributes: previousAttributes,
    },
  } as unknown as StripeWebhookEvent<T>
}
