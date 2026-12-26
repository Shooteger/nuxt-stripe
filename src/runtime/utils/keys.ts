// Test and live mode are part of the key: pk_test_, sk_live_, rk_test_, and sk_org_live_ for
// organization keys. Anything else (a mocked key, a format Stripe adds later) has no known mode.
const MODE = /^(?:pk|sk|rk)_(?:org_)?(test|live)_/

// Keys that can never authenticate a server request: publishable keys, webhook signing secrets, and
// every key with quotes around it (`docker run --env-file` keeps them) or other text in front
const NOT_AN_API_KEY = /^(?:pk_|whsec_|["']|.*[^a-z0-9](?:sk|rk)_(?:org_)?(?:test|live)_)/is

// Copied from an example. Real secrets have no words in them
const PLACEHOLDER = /^whsec_(?:x+$|your[_-]|change[_-]?me|replace|placeholder)/i

export function keyMode(value: unknown): 'test' | 'live' | undefined {
  if (typeof value !== 'string') return undefined
  return MODE.exec(value.trim())?.[1] as 'test' | 'live' | undefined
}

/** True for a pk_..., a whsec_... or a key with other text around it where a secret key is expected */
export function isWrongSecretKey(value: unknown): boolean {
  return typeof value === 'string' && NOT_AN_API_KEY.test(value.trim())
}

/** False for placeholders (`''`, `undefined`, `whsec_...`, `whsec_xxx`): anybody could sign an event with them */
export function isWebhookSecret(value: unknown): value is string {
  return typeof value === 'string' && /^whsec_[\w+/=-]+$/.test(value.trim()) && !PLACEHOLDER.test(value.trim())
}

/**
 * The only thing that may stand in the place of the publishable key, which is sent to every
 * visitor: `pk_` and the characters of a key. Not trimmed: the value is rendered as it is
 */
export function isPublishableKey(value: unknown): value is string {
  return typeof value === 'string' && /^pk_\w+$/.test(value)
}

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^acct_\w+$/.test(value)
}

/**
 * The modes of a test key next to a live key, or undefined when they match or one of them is
 * unknown. Contains no key, so the result is safe to print.
 */
export function modeMismatch(secretKey: unknown, publishableKey: unknown): { 'secret key': string, 'publishable key': string } | undefined {
  const secretMode = keyMode(secretKey)
  const publishableMode = keyMode(publishableKey)
  if (!secretMode || !publishableMode || secretMode === publishableMode) return undefined
  return { 'secret key': secretMode, 'publishable key': publishableMode }
}
