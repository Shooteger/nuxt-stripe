/** JSON with sorted object keys, so `{ a, b }` and `{ b, a }` give the same text */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const source = val as Record<string, unknown>
      return Object.fromEntries(Object.keys(source).sort().map(k => [k, source[k]]))
    }
    return val
  })
}
