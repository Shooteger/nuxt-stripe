import { describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { NuxtStripeError } from '../../src/runtime/errors'
import type { StripeErrorCode } from '../../src/runtime/errors'
import { classifyStripeError } from '../../src/runtime/utils/classifyStripeError'

const SENSITIVE = 'No such customer: cus_1 on acct_1'
const { errors } = Stripe
// What the SDK builds from an error answer of the API
const raw = (fields: object) => ({ message: SENSITIVE, requestId: 'req_1', ...fields }) as never

describe('classifyStripeError', () => {
  it.each([
    [new errors.StripeCardError(raw({ type: 'card_error', code: 'card_declined', statusCode: 402 })), 'customer'],
    [new errors.StripePermissionError(raw({ type: 'invalid_request_error', code: 'account_invalid', statusCode: 403 })), 'account'],
    [new errors.StripeAuthenticationError(raw({ type: 'invalid_request_error', statusCode: 401 })), 'config'],
    [new errors.StripePermissionError(raw({ type: 'invalid_request_error', statusCode: 403 })), 'config'],
    [new errors.StripeRateLimitError(raw({ type: 'rate_limit_error', statusCode: 429 })), 'retry'],
    [new errors.StripeConnectionError(raw({})), 'retry'],
    [new errors.StripeAPIError(raw({ type: 'api_error', statusCode: 500 })), 'retry'],
    [new errors.StripeInvalidRequestError(raw({ type: 'invalid_request_error', code: 'lock_timeout', statusCode: 400 })), 'retry'],
    [new errors.StripeIdempotencyError(raw({ type: 'idempotency_error', code: 'idempotency_key_in_use', statusCode: 409 })), 'retry'],
    [new errors.StripeIdempotencyError(raw({ type: 'idempotency_error', statusCode: 400 })), 'bug'],
    [new errors.StripeInvalidRequestError(raw({ type: 'invalid_request_error', code: 'resource_missing', statusCode: 404 })), 'bug'],
    [new errors.StripeSignatureVerificationError('header', 'payload', raw({})), 'bug'],
  ])('SDK: $type is $1', (error, kind) => {
    const info = classifyStripeError(error)
    expect(info.kind).toBe(kind)
    expect(info.message.includes(SENSITIVE)).toBe(kind === 'customer')
    expect(info.code).toBe(kind === 'customer' ? 'card_declined' : undefined)
  })

  it.each([
    [{ type: 'card_error', code: 'card_declined' }, 'customer'],
    [{ type: 'validation_error', code: 'incomplete_number' }, 'customer'],
    [{ type: 'invalid_request_error', code: 'payment_intent_authentication_failure' }, 'customer'],
    [{ type: 'invalid_request_error', code: 'setup_intent_authentication_failure' }, 'customer'],
    [{ type: 'authentication_error' }, 'config'],
    [{ type: 'api_connection_error' }, 'retry'],
    [{ type: 'api_error' }, 'retry'],
    [{ type: 'rate_limit_error' }, 'retry'],
    [{ type: 'RateLimitError' }, 'retry'],
    [{ statusCode: 503 }, 'retry'],
    [{ type: 'invalid_request_error', code: 'payment_intent_unexpected_state' }, 'bug'],
  ])('plain object: %j is %s', (error, kind) => {
    const info = classifyStripeError({ ...error, message: SENSITIVE })
    expect(info.kind).toBe(kind)
    expect(info.message.includes(SENSITIVE)).toBe(kind === 'customer')
  })

  it.each<[StripeErrorCode, string]>([
    ['NUXT_STRIPE_C002', 'retry'],
    ['NUXT_STRIPE_E001', 'config'],
    ['NUXT_STRIPE_E002', 'config'],
    ['NUXT_STRIPE_E010', 'config'],
    ['NUXT_STRIPE_C001', 'config'],
    ['NUXT_STRIPE_C003', 'config'],
    ['NUXT_STRIPE_C005', 'config'],
    ['NUXT_STRIPE_C004', 'bug'],
    ['NUXT_STRIPE_E014', 'bug'],
    ['NUXT_STRIPE_C008', 'bug'],
  ])('own code %s is %s', (code, kind) => {
    const info = classifyStripeError(new NuxtStripeError(code))
    expect(info.kind).toBe(kind)
    expect(info.message).not.toContain('NUXT_STRIPE')
  })

  it('takes the kind of C008 from its cause', () => {
    const cause = { type: 'api_connection_error' }
    expect(classifyStripeError(new NuxtStripeError('NUXT_STRIPE_C008', undefined, { cause })).kind).toBe('retry')
  })

  it('a request that the module has blocked is a bug, whatever its status is', () => {
    expect(classifyStripeError({ type: 'StripeInvalidRequestError', code: 'NUXT_STRIPE_E005', statusCode: 403 }).kind).toBe('bug')
  })

  it.each([null, undefined, 'text', 42, new Error(SENSITIVE), { type: {}, code: [], statusCode: '500', raw: null }])('%s is a bug', (error) => {
    expect(classifyStripeError(error)).toEqual({ kind: 'bug', message: 'Something went wrong. Please contact support.' })
  })

  it('returns the text of Stripe without the request id, and never the decline code', () => {
    const error = Object.assign(
      new errors.StripeCardError(raw({ message: 'Your card was declined.', type: 'card_error', code: 'card_declined', decline_code: 'stolen_card' })),
      { message: '[req_1] Your card was declined.' },
    )
    expect(classifyStripeError(error)).toEqual({ kind: 'customer', message: 'Your card was declined.', code: 'card_declined', requestId: 'req_1' })
    expect(classifyStripeError({ type: 'card_error' }).message).not.toBe('')
  })
})
