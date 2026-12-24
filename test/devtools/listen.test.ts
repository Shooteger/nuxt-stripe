import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { listenArgs } from '../../src/devtools/listen'

const dir = mkdtempSync(join(tmpdir(), 'nuxt-stripe-listen-'))
afterAll(() => rmSync(dir, { recursive: true }))

function command(options: string, url = 'http://localhost:3000/api/webhook') {
  const file = join(dir, 'webhook.post.ts')
  writeFileSync(file, `export default defineStripeWebhook(${options})`)
  return `stripe ${listenArgs(file, url).join(' ')}`
}

describe('listenArgs', () => {
  it('only asks for the events that have a handler', () => {
    expect(command(`{ on: {
      // 'charge.failed': old,
      'invoice.paid': (event) => { log({ 'not.a.type': 1 }, 'on: {') },
      async "payment_intent.succeeded"(event) {},
    } }`)).toBe('stripe listen --events invoice.paid,payment_intent.succeeded --forward-to http://localhost:3000/api/webhook')
  })

  it.each([
    ['handlers from another object', '{ on: { ...handlers, \'invoice.paid\': pay } }', '--all-snapshot'],
    ['no handler object', '{ onEvent }', '--all-snapshot'],
    ['only thin events', '{ on: { \'v1.billing.meter.error_report_triggered\': log } }', '--all-thin'],
  ])('asks for all events with %s', (_, options, flag) => {
    expect(command(options)).toBe(`stripe listen ${flag} --forward-to http://localhost:3000/api/webhook`)
  })

  it('uses the option for connected accounts for a route that only has that secret', () => {
    expect(command('{ secrets: [\'connect\'], onEvent }')).toContain('--forward-connect-to')
    expect(command('{ secrets: [\'platform\', \'connect\'], onEvent }')).toContain('--forward-to')
  })

  it('accepts the certificate of a local https server', () => {
    expect(command('{ onEvent }', 'https://localhost:3000/api/webhook')).toMatch(/ --skip-verify$/)
  })
})
