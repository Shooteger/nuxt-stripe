import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')

// Every fenced code block, with the route file it describes (`// server/api/x.post.ts`) if it names one
const blocks = [...readme.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map(match => match[1]!)
const routes = blocks
  .map(code => ({ code, file: /^\/\/ (server\/\S+)$/m.exec(code)?.[1] }))
  .filter((block): block is { code: string, file: string } => block.file !== undefined)

describe('README examples', () => {
  it('has a server route to check', () => {
    expect(routes.length).toBeGreaterThan(0)
  })

  // A cache rule for GET requests would hand the same client secret to every visitor
  it.each(routes)('creates nothing in a GET route ($file)', ({ code, file }) => {
    if (/\.create\(/.test(code)) expect(file).toMatch(/\.post\.ts$/)
  })

  // A Stripe error can name the request, the account and a masked key
  it.each(routes)('returns no Stripe error to the browser ($file)', ({ code }) => {
    const returned = [...code.matchAll(/return\s*\{[\s\S]*?\}/g)].map(match => match[0]).join('\n')

    expect(returned).not.toMatch(/\.message|:\s*e\b|:\s*err(?:or)?\b(?!:)/)
  })

  it('calls the payment route with POST', () => {
    const calls = blocks.flatMap(code => code.match(/\$fetch\("\/api\/payment-intent"[^)]*\)/g) ?? [])

    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toContain('method: "POST"')
  })
})
