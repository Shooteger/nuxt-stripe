import type { StripeErrorInfo, StripeErrorKind } from '../types'

const RETRY = 'The payment service is not reachable right now. Please try again.'
const FAILED = 'Something went wrong. Please contact support.'

// Codes of this module. Every other one means that the app has to be changed
const OWN_CODES: Record<string, StripeErrorKind> = {
  NUXT_STRIPE_C002: 'retry',
  NUXT_STRIPE_E001: 'config',
  NUXT_STRIPE_E002: 'config',
  NUXT_STRIPE_E010: 'config',
  NUXT_STRIPE_C001: 'config',
  NUXT_STRIPE_C003: 'config',
  NUXT_STRIPE_C005: 'config',
}

// Types of the server SDK (StripeCardError) and of the API and Stripe.js (card_error), and codes.
// The first match wins
const MATCHES: [StripeErrorKind, string[]][] = [
  ['customer', [
    'StripeCardError', 'card_error', 'validation_error',
    'payment_intent_authentication_failure', 'setup_intent_authentication_failure',
  ]],
  ['account', ['account_invalid']],
  ['config', ['StripeAuthenticationError', 'authentication_error', '401', 'StripePermissionError', '403']],
  ['retry', [
    'StripeRateLimitError', 'RateLimitError', 'StripeConnectionError', 'StripeAPIError',
    'api_error', 'api_connection_error', 'rate_limit_error', 'lock_timeout', 'idempotency_key_in_use', '429',
  ]],
]

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined

/**
 * Tells what to do with an error of Stripe or of this module, with a text that is safe to show:
 * - `customer`: the buyer can fix it, `message` is Stripe's own text
 * - `retry`: try again later
 * - `account`: no access to the connected account
 * - `config`: wrong or missing key
 * - `bug`: everything else
 */
export function classifyStripeError(error: unknown): StripeErrorInfo {
  const { type, rawType, code, statusCode, raw, message, requestId, cause } = (error ?? {}) as Record<string, unknown>

  if (code === 'NUXT_STRIPE_C008' && cause) return classifyStripeError(cause)

  let kind: StripeErrorKind | undefined
  if (text(code)?.startsWith('NUXT_STRIPE_')) {
    kind = OWN_CODES[code as string]
  }
  else {
    const found = [type, rawType, code, statusCode].map(String)
    kind = MATCHES.find(([, names]) => names.some(name => found.includes(name)))?.[0]
    if (!kind && typeof statusCode === 'number' && statusCode >= 500) kind = 'retry'
  }
  kind ??= 'bug'

  const info: StripeErrorInfo = { kind, message: kind === 'retry' ? RETRY : FAILED }
  if (kind === 'customer') {
    // `message` of newer SDK versions starts with the request id
    info.message = text((raw as { message?: unknown } | undefined)?.message) ?? text(message) ?? FAILED
    if (text(code)) info.code = code as string
  }
  if (text(requestId)) info.requestId = requestId as string
  return info
}
