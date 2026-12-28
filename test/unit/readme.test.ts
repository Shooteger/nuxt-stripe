import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const docs = ['README.md', ...readdirSync(`${root}docs`, { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.md'))
  .map(file => `docs/${file}`)]

// Every code block that starts with the server route it describes (`// file: server/api/x.post.ts`)
const routes = docs.flatMap(doc => [...readFileSync(`${root}${doc}`, 'utf8').matchAll(/^```ts\n\/\/ file: (server\/(?:api|routes)\/\S+)\n([\s\S]*?)^```$/gm)]
  .map(match => ({ doc, file: match[1]!, code: match[2]! })))

describe('server routes in the documentation', () => {
  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThan(5)
  })

  // A cache rule for GET requests, or a CDN, would hand the same client secret to every visitor
  it.each(routes)('creates nothing in a GET route ($doc, $file)', ({ code, file }) => {
    if (/\.create\(/.test(code)) expect(file).toMatch(/\.post\.ts$/)
  })

  // A Stripe error can name the request, the account and a masked key: only the text of
  // `classifyStripeError()` goes to the browser
  it.each(routes)('sends no Stripe error to the browser ($doc, $file)', ({ code }) => {
    expect(code).not.toMatch(/(?:return|createError)[^\n]+\b(?:e|err|error|cause)\.message/)
    expect(code).not.toMatch(/(?:return|createError)[^\n]+\berror: (?:e|err|error|cause)\b/)
  })
})
