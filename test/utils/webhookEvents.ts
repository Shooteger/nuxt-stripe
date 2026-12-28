import { createHmac } from 'node:crypto'

export interface SignOptions {
  /** Seconds since 1970 */
  timestamp?: number
}

/** Not the function of the SDK, so the tests do not check the SDK with itself */
export function signatureHeader(body: string, secret: string, { timestamp = Math.floor(Date.now() / 1000) }: SignOptions = {}): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

export function snapshotEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_snapshot1',
    object: 'event',
    type: 'payment_intent.succeeded',
    livemode: false,
    data: { object: { id: 'pi_1', object: 'payment_intent', amount: 1000, metadata: {} as Record<string, string> } },
    ...overrides,
  }
}

export function thinEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_thin1',
    object: 'v2.core.event',
    type: 'v2.core.account[requirements].updated',
    livemode: false,
    created: '2026-12-24T10:00:00.000Z',
    related_object: { id: 'acct_1', type: 'v2.core.account', url: '/v2/core/accounts/acct_1' },
    ...overrides,
  }
}
