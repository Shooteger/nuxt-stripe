// Test and live mode are part of the key: pk_test_, sk_live_, rk_test_, and sk_org_live_ for
// organization keys. Anything else (a mocked key, a format Stripe adds later) has no known mode.
const MODE = /^(?:pk|sk|rk)_(?:org_)?(test|live)_/

// Keys that can never authenticate a server request: publishable keys and webhook signing secrets
const NOT_AN_API_KEY = /^(?:pk|whsec)_/

export function keyMode(value: unknown): 'test' | 'live' | undefined {
  if (typeof value !== 'string') return undefined
  return MODE.exec(value.trim())?.[1] as 'test' | 'live' | undefined
}

/** True for a pk_... or whsec_... where a secret key is expected */
export function isWrongSecretKey(value: unknown): boolean {
  return typeof value === 'string' && NOT_AN_API_KEY.test(value.trim())
}

/**
 * Describes a test key next to a live key, or returns undefined when the modes match or one of
 * them is unknown. The text never contains a key.
 */
export function describeModeMismatch(secretKey: unknown, publishableKey: unknown): string | undefined {
  const secretMode = keyMode(secretKey)
  const publishableMode = keyMode(publishableKey)
  if (!secretMode || !publishableMode || secretMode === publishableMode) return undefined
  return `The secret key is a ${secretMode} key, but the publishable key is a ${publishableMode} key. Stripe.js cannot use objects created in the other mode, so payments will fail. Use two keys of the same mode.`
}
