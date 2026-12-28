import { describe, expect, it } from 'vitest'
import type { Overview } from '../../src/devtools/agent'
import { createState } from '../../src/devtools/state'
import { buildPanel } from '../../src/devtools/view'
import type { PanelData } from '../../src/devtools/view'
import { formatStripeMessage, stripeMessage } from '../../src/runtime/errors'

const overview: Overview = {
  mode: 'test',
  maskedKeys: {},
  versions: {},
  apiVersion: undefined,
  webhookSecrets: { platform: 'set' },
  routes: [{ route: '/api/webhook', method: 'post', file: 'server/api/webhook.post.ts', exact: true, isolated: true, stripeCli: 'stopped' }],
  warnings: [],
  readOnly: undefined,
}

const connect: PanelData['connect'] = { busy: new Set(), error: undefined, linkOf: () => undefined }
const cli: PanelData['cli'] = { isInstalled: true, routes: [{ route: '/api/webhook' }], events: ['invoice.paid'], lastTrigger: undefined }

function build(data: Partial<PanelData> = {}) {
  const { elements } = buildPanel({ overview, listen: { '/api/webhook': 'stripe listen' }, webhooks: [], requests: [], accounts: [], connect, cli, canReplay: () => true, ...data })
  const all = Object.values(elements)
  return {
    elements,
    texts: all.flatMap(({ props }) => typeof props.text === 'string' ? [props.text] : []),
    code: all.flatMap(({ props }) => typeof props.code === 'string' ? [props.code] : []),
    buttons: all.filter(({ type }) => type === 'Button'),
    actions: all.flatMap(({ on }) => on ? [on.press.action.replace('nuxt-stripe:', '')] : []),
    links: all.flatMap(({ props }) => typeof props.href === 'string' ? [props.href] : []),
  }
}

function webhooks(...entries: object[]) {
  const state = createState(() => {})
  for (const entry of entries) state.add({ v: 1, kind: 'webhook', at: 1, path: '/api/webhook', replay: false, thin: false, outcome: 'handled', status: 200, duration: 1, ...entry } as never)
  return state.webhooks
}

describe('buildPanel', () => {
  it('only refers to elements that exist', () => {
    const { elements } = build({ webhooks: webhooks({ id: 'evt_1' }, { outcome: 'failed', status: 500, code: 'NUXT_STRIPE_E015', error: 'x' }) })

    for (const { children } of Object.values(elements)) {
      for (const child of children) expect(elements).toHaveProperty([child])
    }
  })

  // The DevTools cut off a panel that is wider than the window
  it('breaks long lines, and a command stays valid', () => {
    const events = Array.from({ length: 20 }, (_, index) => `customer.subscription.type_${index}`).join(',')
    const command = `stripe listen --events ${events} --forward-to http://localhost:3000/api/webhook`
    const error = `${'word '.repeat(30)}${'x'.repeat(120)}`
    const { code } = build({ listen: { '/api/webhook': command }, webhooks: webhooks({ outcome: 'failed', status: 500, code: 'NUXT_STRIPE_E015', error }) })

    expect(code).toHaveLength(3)
    for (const line of code.flatMap(block => block.split('\n'))) expect(line.length).toBeLessThanOrEqual(70)
    // What a shell does with a backslash at the end of a line
    expect(code[0]!.replaceAll('\\\n', '').replace(/ +/g, ' ')).toBe(command)
    expect(code[2]).toBe(code[0])
    expect(code[1]!.replace(/\s/g, '')).toBe(error.replace(/\s/g, ''))
  })

  it('breaks a long list of thin events inside its quotes', () => {
    const events = Array.from({ length: 6 }, (_, index) => `v2.core.account[configuration.type_${index}].updated`).join(',')
    const command = `stripe listen --events "${events}" --forward-to http://localhost:3000/api/webhook`
    const { code } = build({ listen: { '/api/webhook': command } })

    for (const line of code[0]!.split('\n')) expect(line.length).toBeLessThanOrEqual(70)
    expect(code[0]!.replaceAll('\\\n', '').replace(/ +/g, ' ')).toBe(command)
  })

  it('shows the snippet of a warning as code', () => {
    const message = `${stripeMessage('NUXT_STRIPE_B009', { route: '/api/webhook' })}\n\n{ "routeRules": {} }\n`
    const { texts, code } = build({ overview: { ...overview, warnings: [{ code: 'NUXT_STRIPE_B009', message }] } })

    expect(code).toContain('{ "routeRules": {} }')
    expect(texts).toContainEqual(expect.stringMatching(/^A webhook route .* \(route: \/api\/webhook\)\.$/))
    expect(texts.join()).not.toContain('routeRules')
  })

  it('shows an error of this module without its name', () => {
    const { texts } = build({ webhooks: webhooks({ outcome: 'failed', status: 500, code: 'NUXT_STRIPE_E010', error: formatStripeMessage('NUXT_STRIPE_E010', { unusable: 'connect' }) }) })

    expect(texts).toContain('There is no usable webhook secret for this route (unusable: connect).')
  })

  it('has a replay button only for webhooks that can be sent again', () => {
    const [second, first] = webhooks({ id: 'evt_1' }, { id: 'evt_2' })
    const { buttons } = build({ webhooks: [second!, first!], canReplay: entry => entry === first })

    expect(buttons.filter(({ props }) => props.label === 'Replay')).toMatchObject([{ on: { press: { action: 'nuxt-stripe:replay', params: { key: first!.key } } } }])
  })

  it('offers an onboarding link only for v1 accounts that need one', () => {
    const account = (id: string, api: 'v1' | 'v2', status: 'verified' | 'pending' | 'restricted' | 'rejected', requirements: string[] = []) =>
      ({ id, api, state: { at: 1, status, charges: false, payouts: false, requirements } })
    const accounts: PanelData['accounts'] = [
      { id: 'acct_unknown', api: 'v1' },
      account('acct_verified', 'v1', 'verified'),
      account('acct_due', 'v1', 'verified', ['external_account']),
      account('acct_pending', 'v1', 'pending'),
      account('acct_restricted', 'v1', 'restricted'),
      account('acct_rejected', 'v1', 'rejected', ['external_account']),
      account('acct_v2', 'v2', 'restricted'),
    ]
    const { buttons, texts } = build({ accounts })
    const links = buttons.filter(({ on }) => on?.press.action === 'nuxt-stripe:create-link')

    expect(links.map(({ on }) => on!.press.params)).toEqual([{ id: 'acct_due' }, { id: 'acct_restricted' }])
    expect(texts.join()).toContain('stripe.v2.core.accountLinks')
  })

  it('has no button that contacts Stripe when the panel is read only', () => {
    const { actions, links } = build({
      overview: { ...overview, readOnly: 'the server uses a live key' },
      accounts: [{ id: 'acct_1', api: 'v1', state: { at: 1, status: 'restricted', charges: false, payouts: false, requirements: ['external_account'] } }],
      connect: { ...connect, linkOf: () => '/link' },
    })

    expect(actions).toEqual([])
    expect(links).not.toContain('/link')
  })

  it('shows the error of an account next to it', () => {
    const accounts: PanelData['accounts'] = [{ id: 'acct_1', api: 'v1' }, { id: 'acct_2', api: 'v1' }]
    const { elements } = build({ accounts, connect: { ...connect, error: { name: 'account acct_1', text: 'No such account' } } })
    const shown = Object.values(elements).flatMap(({ props }) => [props.text, props.code]).filter(text => ['acct_1', 'acct_2', 'No such account'].includes(text as string))

    expect(shown).toEqual(['acct_1', 'No such account', 'acct_2'])
  })

  const dynamic = { ...overview.routes[0]!, route: '/api/:tenant/webhook', exact: false }

  it('shows the command for a route with a variable part, which cannot be started here', () => {
    const { texts, code, buttons } = build({
      overview: { ...overview, routes: [dynamic] },
      listen: { [dynamic.route]: 'stripe listen --all-snapshot' },
      cli: { ...cli, routes: [] },
    })

    expect(texts.join()).toContain('variable part')
    expect(texts.join()).not.toContain('no webhook route yet')
    // Overview, Webhooks and Stripe CLI
    expect(code.filter(code => code === 'stripe listen --all-snapshot')).toHaveLength(3)
    expect(buttons.filter(({ props }) => props.label === 'Start')).toEqual([])
  })

  it.each([
    ['the panel is read only', { overview: { ...overview, webhookSecrets: { platform: 'missing' }, readOnly: 'the server uses a live key' } }],
    ['the route has a variable part', { overview: { ...overview, webhookSecrets: { platform: 'missing' }, routes: [dynamic] }, cli: { ...cli, routes: [] } }],
  ] as [string, Partial<PanelData>][])('does not send people to the tab Stripe CLI when %s', (_, data) => {
    expect(build(data).texts.join()).not.toMatch(/tab Stripe CLI|Press Start/)
    expect(build({ overview: { ...overview, webhookSecrets: { platform: 'missing' } } }).texts.join().match(/tab Stripe CLI/g)).toHaveLength(2)
  })

  it('has a stop button while the Stripe CLI starts or listens, and no start button without it', () => {
    const routes = [{ route: '/a', status: 'starting' }, { route: '/b', status: 'listening' }, { route: '/c', status: 'failed', reason: 'x' }] as const
    expect(build({ cli: { ...cli, routes: [...routes] } }).actions).toEqual(expect.arrayContaining(['cli-stop', 'cli-stop', 'cli-start']))

    const { buttons } = build({ cli: { ...cli, isInstalled: false } })
    expect(buttons.filter(({ on }) => on!.press.action.startsWith('nuxt-stripe:cli')).map(({ props }) => props.disabled)).toEqual([true, true])
  })
})
