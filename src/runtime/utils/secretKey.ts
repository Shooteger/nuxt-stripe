// Secret keys (sk_), restricted keys (rk_) and webhook signing secrets (whsec_) must never reach
// the browser. Trimmed first: a pasted env value with a leading space is still a working key.
// `sk_SK` (locale) and `sk_vat` (tax ID type) are normal values.
const SECRET = /^(?:sk|rk|whsec)_(?!(?:[A-Z]{2}|vat)$)/

export function isSecret(value: unknown): boolean {
  return typeof value === 'string' && SECRET.test(value.trim())
}

/**
 * Looks for a secret in every string of a config object and returns the path to the first one
 * (`publishableKey`, `options.foo`), or undefined. Never returns the value itself, so the result
 * is safe to print.
 */
export function findSecret(value: unknown, path = ''): string | undefined {
  if (isSecret(value)) return path
  if (value === null || typeof value !== 'object') return undefined

  for (const [name, child] of Object.entries(value)) {
    const found = findSecret(child, path ? `${path}.${name}` : name)
    if (found !== undefined) return found
  }
  return undefined
}
