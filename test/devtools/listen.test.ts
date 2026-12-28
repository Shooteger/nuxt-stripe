import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { listenArgs, listenCommand } from '../../src/devtools/listen'

const dir = mkdtempSync(join(tmpdir(), 'nuxt-stripe-listen-'))
afterAll(() => rmSync(dir, { recursive: true }))

function command(options: string, url = 'http://localhost:3000/api/webhook') {
  const file = join(dir, 'webhook.post.ts')
  writeFileSync(file, `export default defineStripeWebhook(${options})`)
  return listenCommand(listenArgs(file, url))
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
  ])('asks for all events with %s', (_, options, flag) => {
    expect(command(options)).toBe(`stripe listen ${flag} --forward-to http://localhost:3000/api/webhook`)
  })

  it('only asks for the thin events that have a handler, with quotes for the shell', () => {
    expect(command('{ on: { \'v1.billing.meter.error_report_triggered\': log } }')).toBe('stripe listen --events v1.billing.meter.error_report_triggered --forward-to http://localhost:3000/api/webhook')
    expect(command('{ on: { \'v2.core.account[requirements].updated\': log, \'v1.billing.meter.no_meter_found\': log } }'))
      .toBe('stripe listen --events "v2.core.account[requirements].updated,v1.billing.meter.no_meter_found" --forward-to http://localhost:3000/api/webhook')
  })

  it('leaves out thin events next to snapshot events, the CLI refuses both together', () => {
    expect(command('{ on: { \'invoice.paid\': pay, \'v2.core.account[requirements].updated\': log } }')).toContain('--events invoice.paid --forward-to')
  })

  it('uses the option for connected accounts for a route that only has that secret', () => {
    expect(command('{ secrets: [\'connect\'], onEvent }')).toContain('--forward-connect-to')
    expect(command('{ secrets: [\'platform\', \'connect\'], onEvent }')).toContain('--forward-to')
  })

  it('accepts the certificate of a local https server', () => {
    expect(command('{ onEvent }', 'https://localhost:3000/api/webhook')).toMatch(/ --skip-verify$/)
  })
})
