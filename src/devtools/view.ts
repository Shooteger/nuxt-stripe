import { ERRORS } from '../runtime/errors'
import type { StripeErrorCode } from '../runtime/errors'
import type { StripeAccountStatus, StripeWebhookOutcome } from '../runtime/types'
import type { Overview } from './agent'
import type { CliListener, CliTrigger } from './cli'
import { needsOnboarding } from './connect'
import type { Connect } from './connect'
import { requestWarnings } from './state'
import type { AccountEntry, RequestEntry, WebhookEntry } from './state'

type Color = 'default' | 'success' | 'warning' | 'danger' | 'info'

/** An element of the panel. The DevTools have the components, so no client code is needed */
interface Node {
  type: string
  props: Record<string, unknown>
  children?: Node[]
  on?: { press: { action: string, params: Record<string, unknown> } }
}

export interface PanelSpec {
  root: string
  /** What the person has chosen. A value here is only the start, later changes stay in the browser */
  state: Record<string, unknown>
  elements: Record<string, Omit<Node, 'children'> & { children: string[] }>
}

export interface PanelData {
  overview: Overview
  /** Command for `stripe listen` by route */
  listen: Record<string, string>
  webhooks: readonly WebhookEntry[]
  requests: readonly RequestEntry[]
  accounts: readonly AccountEntry[]
  connect: Pick<Connect, 'busy' | 'error' | 'linkOf'>
  cli: {
    isInstalled: boolean
    /** Without a status: stopped */
    routes: ({ route: string } & Partial<CliListener>)[]
    events: readonly string[]
    lastTrigger: CliTrigger | undefined
  }
  canReplay: (entry: WebhookEntry) => boolean
}

const MAX_ROWS = 50

const column = (children: Node[], props = {}): Node => ({ type: 'Stack', props: { gap: 8, ...props }, children })
const row = (children: Node[], props = {}): Node => ({ type: 'Stack', props: { direction: 'row', gap: 8, align: 'center', wrap: true, ...props }, children })
const text = (text: string, props = {}): Node => ({ type: 'Text', props: { text, ...props } })
const muted = (value: string) => text(value, { color: 'muted' })
const badge = (text: string, variant: Color = 'default'): Node => ({ type: 'Badge', props: { text, variant } })
const card = (title: string, children: Node[]): Node => ({ type: 'Card', props: { title }, children: [column(children, { gap: 12 })] })
const button = (label: string, action: string, params: Record<string, unknown>, props = {}): Node =>
  ({ type: 'Button', props: { label, ...props }, on: { press: { action: `nuxt-stripe:${action}`, params } } })
const codeBlock = (code: string, language: string): Node => ({ type: 'CodeBlock', props: { code, language } })

// A long line makes the whole panel wider than the window, and the DevTools cut that off. This many
// characters fit into a window of 800 px
const LINE = 68
const errorBlock = (error: string) => codeBlock(error.replace(new RegExp(`.{1,${LINE}}(?:\\s|$)|.{${LINE}}`, 'g'), '$&\n').trim(), 'text')

/** The same command in several lines, ready to copy into a shell */
function commandBlock(command: string): Node {
  const lines = command.length <= LINE
    ? command
    : command
        .replaceAll(' --', ' \\\n  --')
        // The first line has `--events` in front
        .replace(/[\w.,[\]]{57,}/g, list => list.replace(/[\w.,[\]]{1,55},\b/g, '$&\\\n'))
  return codeBlock(lines, 'bash')
}

/** Fixed width, so the cells of all rows are below each other */
const cell = (width: number, child: Node): Node => ({ type: 'Stack', props: { flex: `0 0 ${width}px`, align: 'start' }, children: [child] })
const wideCell = (children: Node[]): Node => ({ type: 'Stack', props: { flex: '1 1 0', gap: 2 }, children })
const header = (widths: (number | undefined)[], titles: string[]) => row(titles.map((title, index) => {
  const label = text(title, { variant: 'caption' })
  return widths[index] ? cell(widths[index], label) : wideCell([label])
}), { gap: 12, wrap: false })

/** Long ids keep their start and end, those are the parts people compare */
export function shorten(value: string, max: number): string {
  if (value.length <= max) return value
  const end = Math.floor((max - 1) / 3)
  return `${value.slice(0, max - 1 - end)}…${value.slice(-end)}`
}

const time = (at: number) => new Date(at).toLocaleTimeString('en-GB')
const milliseconds = (value: number) => value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`

const OUTCOMES: Record<StripeWebhookOutcome, Color> = {
  handled: 'success',
  unhandled: 'default',
  duplicate: 'default',
  skipped: 'default',
  invalid: 'danger',
  busy: 'warning',
  retry: 'warning',
  failed: 'danger',
}

const MODES: Record<string, [label: string, color: Color]> = {
  test: ['Test mode', 'success'],
  live: ['Live mode', 'danger'],
  none: ['No secret key', 'danger'],
  unknown: ['Unknown key', 'warning'],
  starting: ['Waiting for the server', 'default'],
}

/** The parts of a message of this module before and after its fix */
function splitMessage(code: StripeErrorCode, message: string): [problem: string, rest: string] {
  const [before, after = ''] = message.split(` Fix: ${ERRORS[code].fix}.`)
  return [before!.split(`${code}: `).at(-1)!, after]
}

/** Whether the tab Stripe CLI has a Start button */
const canStart = ({ overview, cli }: PanelData) => !overview.readOnly && cli.routes.length > 0

function overviewTab(data: PanelData): Node {
  const { overview, listen } = data
  const { warnings, versions, webhookSecrets, routes, readOnly } = overview
  const secrets = Object.entries(webhookSecrets)

  return column([
    row([text('Stripe', { variant: 'heading' }), badge(...MODES[overview.mode]!)]),
    ...readOnly && overview.mode !== 'starting' ? [muted(`Read only: webhooks cannot be sent again, because ${readOnly}.`)] : [],

    warnings.length
      ? card(`Problems (${warnings.length})`, warnings.map(({ code, message }) => {
          const [problem, snippet] = splitMessage(code, message)
          return column([
            row([badge(code, 'warning'), text(problem)]),
            muted(`How to fix it: ${ERRORS[code].fix}.`),
            ...snippet?.trim() ? [codeBlock(snippet.trim(), 'json')] : [],
          ], { gap: 4 })
        }))
      : text('No problems found in the setup.', { color: 'success' }),

    card('Keys and versions', [{ type: 'KeyValueTable', props: { data: {
      'Secret key': overview.maskedKeys.secret ?? 'not set',
      'Publishable key': overview.maskedKeys.publishable ?? 'not set',
      'Stripe API version': overview.apiVersion ?? 'unknown',
      ...Object.fromEntries(Object.entries(versions).map(([name, version]) => [name, version ?? 'not installed'])),
    } } }]),

    card('Webhook secrets', [
      row(secrets.map(([name, value]) => badge(`${name}: ${value}`, value === 'set' ? 'success' : 'default'))),
      muted(secrets.some(([, value]) => value === 'set')
        ? 'A secret proves that an event really comes from Stripe.'
        : `Stripe signs every event with a secret. ${canStart(data) ? 'While stripe listen runs in the tab Stripe CLI, you need none. ' : ''}If you run stripe listen in your own terminal, it prints the one for this computer: put it in your .env as NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM.`),
    ]),

    card('Webhook routes', routes.length
      ? routes.map(({ route, method, file }) => column([
          row([badge(method?.toUpperCase() ?? 'ANY'), text(route, { variant: 'code' }), muted(file)]),
          commandBlock(listen[route] ?? ''),
        ]))
      : [noRoutes()]),
  ], { gap: 16 })
}

const noRoutes = () => column([
  text('This app has no webhook route yet. Stripe uses it to tell you about payments. Create the file server/api/stripe/webhook.post.ts:'),
  codeBlock(`import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  on: {
    'checkout.session.completed': async (event) => {
      console.log('Paid:', event.data.object.id)
    },
  },
})`, 'ts'),
])

const rowsNote = (total: number) => total > MAX_ROWS ? [muted(`Showing the newest ${MAX_ROWS} of ${total}.`)] : []

function webhooksTab(data: PanelData): Node {
  const { webhooks, overview, listen, canReplay } = data
  if (!webhooks.length) {
    const commands = overview.routes.map(({ route }) => commandBlock(listen[route] ?? ''))
    return column([
      text('No webhooks yet', { variant: 'subheading' }),
      ...commands.length
        ? [
            ...canStart(data) ? [text('Press Start in the tab Stripe CLI, or use your own terminal.')] : [],
            text(`${commands.length > 1 ? 'These commands, each in its own terminal, send' : 'This command, in a second terminal, sends'} the events of your Stripe test account to this app:`),
            ...commands,
            muted('Then make a test payment, and the event shows up here with the result of your handler.'),
          ]
        : [noRoutes()],
    ])
  }

  const widths = [64, undefined, 124, 72, 76]
  return column([
    ...rowsNote(webhooks.length),
    header(widths, ['Time', 'Event', 'Result', 'Duration', '']),
    ...webhooks.slice(0, MAX_ROWS).flatMap((entry) => {
      const details = [
        entry.id && shorten(entry.id, 32),
        entry.account && `account ${shorten(entry.account, 28)}`,
        entry.source && `secret ${shorten(entry.source, 20)}`,
        entry.replay && 'sent again from here',
      ].filter(Boolean).join(' · ')
      const { code } = entry
      // The error can be a message of this module, that would be the same text twice
      const own = !!code && !!entry.error?.includes(ERRORS[code].cause)
      return [
        { type: 'Divider', props: {} },
        row([
          cell(widths[0]!, muted(time(entry.at))),
          wideCell([
            text(entry.type ? shorten(entry.type, 60) : `Refused request to ${shorten(entry.path, 40)}`, { weight: 'medium' }),
            ...details ? [text(details, { variant: 'caption' })] : [],
          ]),
          cell(widths[2]!, badge(`${entry.status} ${entry.outcome}`, OUTCOMES[entry.outcome])),
          cell(widths[3]!, muted(milliseconds(entry.duration))),
          cell(widths[4]!, canReplay(entry)
            ? button('Replay', 'replay', { key: entry.key })
            : text('')),
        ], { gap: 12, wrap: false }),
        ...code
          ? [column([
              row([badge(code, 'danger'), text(own ? splitMessage(code, entry.error!)[0] : `${ERRORS[code].cause}.`)]),
              muted(`How to fix it: ${ERRORS[code].fix}.`),
              ...entry.error && !own ? [errorBlock(entry.error)] : [],
            ], { gap: 4, padding: 8 })]
          : [],
      ]
    }),
  ])
}

function requestsTab({ requests }: PanelData): Node {
  if (!requests.length) {
    return column([
      text('No requests yet', { variant: 'subheading' }),
      text('Every call that your server makes with useServerStripe(event) shows up here.'),
    ])
  }

  const warnings = requestWarnings(requests)
  const found = new Set([...warnings.values()].flat())
  const widths = [64, undefined, 56, 72]
  return column([
    ...found.has('missing account') ? [row([badge('missing account', 'warning'), text('The same request also ran for a connected account. Check if this one should have used it, too.')])] : [],
    ...found.has('duplicate') ? [row([badge('duplicate', 'warning'), text('The same request ran twice within a second. Often one call is enough.')])] : [],
    ...rowsNote(requests.length),
    header(widths, ['Time', 'Request', 'Status', 'Duration']),
    ...requests.slice(0, MAX_ROWS).flatMap((entry) => {
      const details = [
        entry.stripeAccount ? `account ${shorten(entry.stripeAccount, 28)}` : 'platform account',
        entry.requestId && shorten(entry.requestId, 32),
        entry.devtools && 'sent by this panel',
      ].filter(Boolean).join(' · ')
      const failed = entry.status === 0 || entry.status >= 400
      return [
        { type: 'Divider', props: {} },
        row([
          cell(widths[0]!, muted(time(entry.at))),
          wideCell([
            row([
              text(`${entry.method} ${shorten(entry.path, 64)}`, { weight: 'medium' }),
              ...entry.devtools ? [badge('DevTools', 'info')] : [],
              ...(warnings.get(entry.key) ?? []).map(warning => badge(warning, 'warning')),
            ]),
            text(details, { variant: 'caption' }),
          ]),
          cell(widths[2]!, badge(entry.status ? String(entry.status) : 'none', failed ? 'danger' : 'success')),
          cell(widths[3]!, muted(milliseconds(entry.elapsed))),
        ], { gap: 12, wrap: false }),
      ]
    }),
  ])
}

const ACCOUNTS: Record<StripeAccountStatus, Color> = {
  verified: 'success',
  pending: 'info',
  restricted: 'warning',
  rejected: 'danger',
}

const date = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const yesNo = (value: boolean) => value ? 'yes' : 'no'

function connectTab({ accounts, connect: { busy, error, linkOf }, overview: { readOnly } }: PanelData): Node {
  const errorOf = (name: string) => error?.name === name ? [errorBlock(error.text)] : []
  const load = readOnly
    ? [muted(`Read only: Stripe is not asked for an account, because ${readOnly}.`)]
    : [
        row([
          button('Load accounts', 'load-accounts', { api: 'v1' }, { loading: busy.has('accounts v1') }),
          button('Load v2 accounts', 'load-accounts', { api: 'v2' }, { loading: busy.has('accounts v2') }),
          muted('Asks Stripe for the first 10 connected accounts.'),
        ], { padding: 4 }),
        ...errorOf('accounts v1'),
        ...errorOf('accounts v2'),
      ]
  if (!accounts.length) {
    return column([
      text('No connected accounts yet', { variant: 'subheading' }),
      text('An account shows up here when your app uses it in a request, or when a webhook belongs to it.'),
      ...load,
    ], { gap: 12 })
  }

  const widths = [undefined, 96, 72, 72, 112]
  return column([
    ...load,
    ...rowsNote(accounts.length),
    header(widths, ['Account', 'State', 'Charges', 'Payouts', '']),
    ...accounts.slice(0, MAX_ROWS).flatMap((entry) => {
      const { id, api, lastUse, state } = entry
      const link = readOnly ? undefined : linkOf(id)
      const details = [
        api === 'v2' && 'v2 account',
        lastUse ? `last used ${time(lastUse.at)} by ${shorten(lastUse.by, 60)}` : 'not used by your app yet',
        state && `state of ${time(state.at)}`,
      ].filter(Boolean).join(' · ')
      return [
        { type: 'Divider', props: {} },
        row([
          wideCell([text(shorten(id, 40), { weight: 'medium' }), text(details, { variant: 'caption' })]),
          cell(widths[1]!, state ? badge(state.status, ACCOUNTS[state.status]) : muted('not loaded')),
          cell(widths[2]!, muted(state ? yesNo(state.charges) : '')),
          cell(widths[3]!, muted(state ? yesNo(state.payouts) : '')),
          cell(widths[4]!, readOnly ? text('') : button(state ? 'Load again' : 'Load state', 'load-account', { id }, { loading: busy.has(`account ${id}`) })),
        ], { gap: 12, wrap: false }),
        ...errorOf(`account ${id}`),
        ...errorOf(`link ${id}`),
        ...state?.requirements.length
          ? [column([
              text(`Stripe still needs${state.deadline ? ` until ${date(state.deadline)}` : ''}:`),
              row(state.requirements.map(name => text(name, { variant: 'code' }))),
            ], { gap: 4, padding: 8 })]
          : [],
        ...!readOnly && needsOnboarding(entry)
          ? [row([
              link
                ? { type: 'Link', props: { href: link, label: 'Open the onboarding', external: true } }
                : button('Create onboarding link', 'create-link', { id }, { loading: busy.has(`link ${id}`) }),
              muted(link ? 'Works once and only for a few minutes. Whoever opens it can enter details for this account.' : ''),
            ], { padding: 8 })]
          : [],
        ...state?.status === 'restricted' && api === 'v2'
          ? [column([muted('createStripeOnboardingLink only uses the v1 API. Create the link for a v2 account with stripe.v2.core.accountLinks.')], { padding: 8 })]
          : [],
      ]
    }),
  ])
}

const LISTENING: Record<'stopped' | CliListener['status'], Color> = {
  stopped: 'default',
  starting: 'info',
  listening: 'success',
  failed: 'danger',
}

const TRIGGERED: Record<CliTrigger['status'], Color> = { running: 'info', done: 'success', failed: 'danger' }

function cliTab({ cli, listen, accounts, overview: { readOnly, routes } }: PanelData): Node {
  if (readOnly) return column([text('Stripe CLI', { variant: 'subheading' }), text(`The Stripe CLI cannot be started here, because ${readOnly}.`)])

  const { lastTrigger } = cli
  const others = routes.filter(({ route }) => !cli.routes.some(other => other.route === route))
  return column([
    ...cli.isInstalled
      ? []
      : [card('The Stripe CLI is not installed', [
          text('It was not found in PATH. Install it and restart the dev server. It gets the test key of this app.'),
          { type: 'Link', props: { href: 'https://docs.stripe.com/stripe-cli', label: 'Install the Stripe CLI', external: true } },
        ])],

    card('Receive events', [
      text('Sends the events of your Stripe test account to this app. The app accepts them without a signing secret in your .env, as long as the command runs here.'),
      ...cli.routes.map(({ route, status = 'stopped' as const, reason }) => column([
        row([
          text(route, { variant: 'code' }),
          badge(status, LISTENING[status]),
          status === 'starting' || status === 'listening'
            ? button('Stop', 'cli-stop', { route })
            : button('Start', 'cli-start', { route }, { disabled: !cli.isInstalled }),
        ]),
        ...reason ? [errorBlock(reason)] : [],
        commandBlock(listen[route] ?? ''),
        ...status === 'listening' ? [muted('Ends when you change nuxt.config.ts. Then reload this page and press Start again.')] : [],
      ])),
      ...others.map(({ route }) => column([
        text(route, { variant: 'code' }),
        muted('This path has a variable part. Run the command in your own terminal, with a real address:'),
        commandBlock(listen[route] ?? ''),
      ])),
      ...routes.length ? [] : [noRoutes()],
    ]),

    card('Create a test event', [
      text('Runs stripe trigger. This creates real test data in your Stripe test account, and an event only arrives when a running command above forwards it.'),
      row([
        { type: 'Select', props: { label: 'Event', native: true, options: cli.events.map(value => ({ value, label: value })), value: { $bindState: '/trigger/type' } } },
        { type: 'Select', props: {
          label: 'Account',
          native: true,
          options: [{ value: '', label: 'Your platform' }, ...accounts.slice(0, MAX_ROWS).map(({ id }) => ({ value: id, label: shorten(id, 32) }))],
          value: { $bindState: '/trigger/account' },
        } },
        button('Create event', 'cli-trigger', { type: { $state: '/trigger/type' }, account: { $state: '/trigger/account' } }, {
          disabled: !cli.isInstalled,
          loading: lastTrigger?.status === 'running',
        }),
      ], { align: 'end' }),
      ...lastTrigger ? [row([text(lastTrigger.type, { variant: 'code' }), badge(lastTrigger.status, TRIGGERED[lastTrigger.status])])] : [],
      ...lastTrigger?.reason ? [errorBlock(lastTrigger.reason)] : [],
    ]),
  ], { gap: 16 })
}

// https://docs.stripe.com/testing
const TEST_CARDS = [
  ['Payment succeeds', '4242 4242 4242 4242'],
  ['Customer has to confirm with 3D Secure', '4000 0000 0000 3220'],
  ['Card is declined', '4000 0000 0000 0002'],
  ['Declined: not enough money', '4000 0000 0000 9995'],
  ['Declined: card has expired', '4000 0000 0000 0069'],
  ['Declined: wrong CVC', '4000 0000 0000 0127'],
  ['Card can be saved, but later payments fail', '4000 0000 0000 0341'],
  ['Payment succeeds, then the customer disputes it', '4061 2199 4639 3810'],
]

const testCardsTab = (): Node => column([
  text('Use these numbers in your own checkout, with any date in the future and any CVC. They only work with test keys.'),
  { type: 'DataTable', props: {
    columns: [{ key: 'scenario', label: 'What happens' }, { key: 'number', label: 'Card number' }],
    rows: TEST_CARDS.map(([scenario, number]) => ({ scenario, number })),
  } },
  { type: 'Link', props: { href: 'https://docs.stripe.com/testing', label: 'All test cards in the Stripe docs', external: true } },
])

export function buildPanel(data: PanelData): PanelSpec {
  const failed = data.webhooks.filter(({ outcome }) => OUTCOMES[outcome] === 'danger').length
  const problems = data.overview.warnings.length
  const listening = data.cli.routes.some(({ status }) => status === 'listening')
  const root: Node = {
    type: 'Tabs',
    props: {
      tabs: [
        { value: 'overview', label: 'Overview', ...problems ? { badge: String(problems), badgeVariant: 'warning' } : {} },
        { value: 'webhooks', label: 'Webhooks', ...failed ? { badge: `${failed} failed`, badgeVariant: 'danger' } : {} },
        { value: 'requests', label: 'Requests' },
        { value: 'connect', label: 'Connect' },
        { value: 'cli', label: 'Stripe CLI', ...listening ? { badge: 'listening', badgeVariant: 'success' } : {} },
        { value: 'cards', label: 'Test cards' },
      ],
    },
    children: [overviewTab(data), webhooksTab(data), requestsTab(data), connectTab(data), cliTab(data), testCardsTab()].map(tab => column([tab], { padding: 8 })),
  }

  // The DevTools want a flat map
  const elements: PanelSpec['elements'] = {}
  function add({ children = [], ...node }: Node, id: string): string {
    elements[id] = { ...node, children: children.map((child, index) => add(child, `${id}.${index}`)) }
    return id
  }
  return { root: add(root, 'panel'), state: { trigger: { type: data.cli.events[0], account: '' } }, elements }
}
