// Secret keys (sk_), restricted keys (rk_) and webhook signing secrets (whsec_) must never reach
// the browser. Trimmed first: a pasted env value with a leading space is still a working key.
// `sk_SK` (locale) and `sk_vat` (tax ID type) are normal values.
const PREFIX = /^(?:sk|rk|whsec)_(?!(?:[A-Z]{2}|vat)$)/

// The full shape of such a key, anywhere in the value: `docker run --env-file` keeps quotes around
// it, and pasted values start with `Bearer ` or the name of the variable.
// Without a lookbehind, this also runs in browsers that cannot parse one (Safari before 16.4).
const SHAPE = /(?:^|[^a-z0-9])(?:(?:sk|rk)_(?:org_)?(?:test|live)_|whsec_)[a-z0-9]/i

const containsSecret = (value: unknown) => typeof value === 'string' && SHAPE.test(value)

export function isSecret(value: unknown): boolean {
  return containsSecret(value) || (typeof value === 'string' && PREFIX.test(value.trim()))
}

/**
 * Looks for a secret in every string of a config object and returns the path to the first one
 * (`publishableKey`, `options.foo`), or undefined. Never returns the value itself, so the result
 * is safe to print.
 */
export function findSecret(value: unknown, path = '', test = isSecret): string | undefined {
  if (test(value)) return path
  if (value === null || typeof value !== 'object') return undefined

  for (const [name, child] of Object.entries(value)) {
    // A property name is rendered like a value. Only the full shape counts here (`sk_SK` can be a
    // name), and the name is not printed: it is the secret
    if (containsSecret(name)) return path ? `${path}.<property name>` : '<property name>'

    const found = findSecret(child, path ? `${path}.${name}` : name, test)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * The same for a whole `runtimeConfig.public`, which is sent to every visitor. Outside of `stripe`
 * only the full shape counts: `sk_SK` is a locale there.
 */
export function findPublicSecret(config: unknown): string | undefined {
  return findSecret((config as { stripe?: unknown } | undefined)?.stripe, 'stripe') ?? findSecret(config, '', containsSecret)
}

/** Replaces keys, signing secrets and client secrets in a text that is going to be logged */
export function redactSecrets(text: string): string {
  // No lookbehind: this file is part of the browser bundle, and older Safari versions cannot parse it
  return text
    .replace(/(^|[^A-Za-z0-9])(sk|rk|ek|whsec)_[^\s"'`,;()<>]+/g, '$1$2_***')
    // Right behind a letter or digit only the full shape counts: `\nsk_live_` in JSON, `%3Dsk_live_`
    .replace(/((?:sk|rk|ek)_(?:org_)?(?:test|live)|whsec)_[\w+/=-]+/g, '$1_***')
    .replace(/_secret_[^\s"'`,;()<>]+/g, '_secret_***')
}
