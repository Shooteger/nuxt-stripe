import { describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { describeCause, NuxtStripeError } from '../../src/runtime/errors'

describe('NuxtStripeError', () => {
  it('has one text with the code, what was found and the fix', () => {
    const error = new NuxtStripeError('NUXT_STRIPE_E001', { found: 'a', also: 'b' })

    expect(error.message).toBe('[@shooteger/nuxt-stripe] NUXT_STRIPE_E001: No secret key is configured (found: a, also: b). Fix: Set NUXT_STRIPE_SECRET_KEY.')
    expect(error).toMatchObject({ name: 'NuxtStripeError', code: 'NUXT_STRIPE_E001', fix: 'Set NUXT_STRIPE_SECRET_KEY' })
  })

  // h3 copies these from a thrown error into the response
  it.each(['statusCode', 'statusMessage', 'data'])('has no %s', (field) => {
    expect(new NuxtStripeError('NUXT_STRIPE_E001')).not.toHaveProperty(field)
  })
})

describe('describeCause', () => {
  it('describes a Stripe error without the objects it carries', () => {
    const error = Stripe.errors.StripeError.generate({
      type: 'card_error',
      code: 'card_declined',
      message: 'Your card was declined.',
      statusCode: 402,
      requestId: 'req_1',
      payment_intent: { client_secret: 'pi_1_secret_LEAK', receipt_email: 'LEAK@example.com' },
    } as never)
    const text = describeCause(new NuxtStripeError('NUXT_STRIPE_E015', {}, { cause: error }))

    for (const part of ['NUXT_STRIPE_E015', 'Your card was declined.', 'code: card_declined', 'type: StripeCardError', 'statusCode: 402', 'requestId: req_1', 'errors.test.ts']) {
      expect(text).toContain(part)
    }
    expect(text).not.toContain('LEAK')
  })

  it('does not print the body and the header of a signature error', async () => {
    const stripe = new Stripe('sk_test_LEAK')
    const error = await stripe.webhooks.constructEventAsync('{"id":"BODY"}', 't=1,v1=HEADER', 'whsec_LEAK').catch(e => e)

    expect(describeCause(error)).toContain('StripeSignatureVerificationError')
    expect(describeCause(error)).not.toMatch(/BODY|HEADER|LEAK/)
  })

  it.each([
    'Invalid key: sk_live_LEAK',
    'key=rk_test_LEAK, next',
    '"sk_org_live_LEAK"',
    'ek_test_LEAK',
    'whsec_LEAK/+=LEAK',
    'No such intent: pi_1_secret_LEAK',
    'accs_secret__LEAK',
    '{"env":"A=1\\nsk_live_LEAK"}',
    'https://example.com/?key%3Drk_test_LEAK',
    '\u001B[31mwhsec_LEAK/+=LEAK_LEAK-LEAK',
  ])('replaces keys and client secrets in the text (%s)', (message) => {
    expect(describeCause(new Error(message))).not.toContain('LEAK')
  })

  it.each([
    [null, 'null'],
    ['text', 'text'],
    [{}, 'Unknown error'],
    [{ message: 'plain object', code: { nested: true } }, 'plain object'],
  ])('accepts what is no error (%j)', (value, expected) => {
    expect(describeCause(value)).toBe(expected)
  })

  it('ends with errors that point to each other', () => {
    const a = new Error('a')
    a.cause = new Error('b', { cause: a })

    expect(describeCause(a).match(/Cause:/g)).toHaveLength(3)
  })
})
