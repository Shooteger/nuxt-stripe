import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { isAccountId } from '../runtime/utils/keys'
import { redact } from './state'

// Runs the Stripe CLI for the panel. The program is started directly and never through a shell.
// A click can only choose from lists that this module has made: routes, event types and accounts.

export interface CliListener {
  status: 'starting' | 'listening' | 'failed'
  reason?: string
}

export interface CliTrigger {
  type: string
  status: 'running' | 'done' | 'failed'
  reason?: string
}

const READY_TIMEOUT = 30_000
const TRIGGER_TIMEOUT = 60_000
const MAX_OUTPUT = 4000

// The environment of a dev server is full of passwords, and the CLI needs none of them
const PASSED_ON = [
  'PATH', 'HOME', 'XDG_CONFIG_HOME', 'TMPDIR', 'LANG',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'TEMP', 'TMP',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'STRIPE_CLI_TELEMETRY_OPTOUT', 'DO_NOT_TRACK',
]

/** The program in PATH. `spawn` is not asked: on Windows it also looks into the current folder */
export function findCli(): string | undefined {
  const name = process.platform === 'win32' ? 'stripe.exe' : 'stripe'
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const file = join(dir, name)
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    }
    catch {
      // Not in this folder
    }
  }
  return undefined
}

function describeExit(lines: string[], code: number | null): string {
  const line = lines.findLast(line => /error|fail|fatal|invalid|unknown|denied/i.test(line)) ?? lines.at(-1)
  const isRefused = lines.some(line => /api[ _-]?key|unauthori[sz]ed|\b40[13]\b|permission|log(?:ged)?[ -]?in\b/i.test(line))
  return [
    `The Stripe CLI stopped${code === null ? '' : ` with exit code ${code}`}.`,
    ...isRefused ? ['Stripe probably did not accept the key of this app. A restricted key needs the permissions for the Stripe CLI.'] : [],
    ...line ? [`Its last message: ${redact(line)}`] : [],
  ].join(' ')
}

/** To the whole group: the `stripe` of the npm package is only a script that starts the real program */
function signal(child: ChildProcess, name: NodeJS.Signals) {
  if (process.platform === 'win32' || !child.pid) return child.kill(name)
  try {
    process.kill(-child.pid, name)
  }
  catch {
    // Already gone
  }
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export function createCli(options: {
  /** Throws when the panel is read only */
  assertAllowed: () => void
  /** The key of the app. Asked for on every start and not kept */
  key: () => Promise<string>
  /** The arguments of `stripe listen` by route */
  routes: () => Record<string, string[]>
  /** For `stripe trigger` */
  events: () => string[]
  accounts: () => string[]
  onChange: () => void
  /** All signing secrets in use, after every change */
  onSecrets: (secrets: string[]) => void
}) {
  type Listener = CliListener & { args: string[], secret?: string, child?: ChildProcess }
  const listeners = new Map<string, Listener>()
  const children = new Set<ChildProcess>()
  let lastTrigger: CliTrigger | undefined

  function changed() {
    options.onSecrets(secrets())
    options.onChange()
  }

  const secrets = () => [...new Set([...listeners.values()].flatMap(({ secret }) => secret ?? []))]

  function kill(child: ChildProcess | undefined) {
    if (!child || !children.has(child)) return
    signal(child, 'SIGTERM')
    const timer = setTimeout(signal, 3000, child, 'SIGKILL')
    timer.unref()
    child.once('close', () => clearTimeout(timer))
  }

  // The last chance, nobody is there to try again later
  const killAll = () => children.forEach(child => signal(child, 'SIGKILL'))
  const signalHandlers = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map(name => [name, () => {
    killAll()
    // Without our listener, the signal would have ended this process
    if (!process.listenerCount(name)) process.kill(process.pid, name)
  }] as const)

  function track(child: ChildProcess) {
    if (!children.size) {
      process.on('exit', killAll)
      // First, so that `listenerCount` still has the `once` listeners of others
      for (const [name, handler] of signalHandlers) process.prependOnceListener(name, handler)
    }
    children.add(child)
  }

  function untrack(child: ChildProcess) {
    if (!children.delete(child) || children.size) return
    process.off('exit', killAll)
    for (const [name, handler] of signalHandlers) process.off(name, handler)
  }

  async function prepare(): Promise<{ file: string, key: string }> {
    const file = findCli()
    if (!file) throw new Error('The Stripe CLI is not installed, or its folder is not in PATH.')
    const key = await options.key()
    options.assertAllowed()
    // Never a live key. An organization key (sk_org_) does not name an account
    if (!/^[sr]k_test_\w+$/.test(key)) throw new Error('The Stripe CLI needs a secret key (sk_test_) or a restricted key (rk_test_) of the test mode.')
    return { file, key }
  }

  /** `onOutput` gets the last output of one stream, with everything that is new */
  function launch({ file, key }: { file: string, key: string }, args: string[], onOutput?: (text: string) => void) {
    const env = Object.fromEntries(PASSED_ON.flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]))
    // Not as `--api-key`: every user of the machine can see the arguments of a process
    const child = spawn(file, args, {
      env: { ...env, STRIPE_API_KEY: key },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own group, see `signal`
      detached: process.platform !== 'win32',
    })
    track(child)

    const tails = [child.stdout, child.stderr].map((stream) => {
      const tail = { text: '' }
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        tail.text += chunk
        onOutput?.(tail.text)
        // Only whole lines: the first one could start in the middle of a secret
        if (tail.text.length > MAX_OUTPUT) tail.text = tail.text.slice(-MAX_OUTPUT).replace(/^[^\r\n]*/, '')
      })
      return tail
    })

    const closed = new Promise<string | undefined>((resolve) => {
      child.on('error', (error) => {
        untrack(child)
        resolve(`The Stripe CLI could not be started: ${redact(error.message)}`)
      })
      child.on('close', (code) => {
        untrack(child)
        const lines = tails.flatMap(({ text }) => stripVTControlCharacters(text).split(/[\r\n]+/)).map(line => line.trim()).filter(Boolean)
        resolve(code === 0 ? undefined : describeExit(lines, code))
      })
    })
    return { child, closed }
  }

  /** Whether an event of `stripe trigger` arrives at a route of the app */
  const forwards = ({ status, args }: Listener, type: string, account: unknown) => status === 'listening'
    && (!!account || !args.includes('--forward-connect-to'))
    && args.some(arg => arg === '--all-snapshot' || arg.split(',').includes(type))

  const cli = {
    /** Without the secret, this goes to the panel */
    listener(route: string): CliListener | undefined {
      const { status, reason } = listeners.get(route) ?? {}
      return status && { status, reason }
    },
    get lastTrigger() {
      return lastTrigger
    },
    secrets,

    async start(route: unknown): Promise<void> {
      options.assertAllowed()
      const routes = options.routes()
      if (typeof route !== 'string' || !Object.hasOwn(routes, route)) throw new Error('This is not a webhook route of the app.')
      const args = routes[route]!
      if (['starting', 'listening'].includes(listeners.get(route)?.status ?? '')) return

      const listener: Listener = { status: 'starting', args }
      listeners.set(route, listener)
      changed()
      // Somebody can press Stop at any time
      const isCurrent = () => listeners.get(route) === listener
      const fail = (reason: string) => {
        if (!isCurrent()) return
        kill(listener.child)
        listeners.set(route, { status: 'failed', reason, args })
        changed()
      }

      try {
        const program = await prepare()
        if (!isCurrent()) return
        const { child, closed } = launch(program, args, (output) => {
          // With the character behind it, the rest can be in the next chunk
          const secret = listener.secret ? undefined : /(whsec_[\w+/=-]+)[^\w+/=-]/.exec(output)?.[1]
          if (!secret || !isCurrent()) return
          clearTimeout(timer)
          Object.assign(listener, { status: 'listening', secret })
          changed()
        })
        listener.child = child
        const timer = setTimeout(() => fail(`The Stripe CLI did not print a signing secret within ${READY_TIMEOUT / 1000} seconds, so it was stopped.`), READY_TIMEOUT)
        void closed.then((reason = 'The Stripe CLI stopped by itself.') => {
          clearTimeout(timer)
          fail(reason)
        })
      }
      catch (error) {
        fail(messageOf(error))
      }
    },

    stop(route: unknown): void {
      const listener = listeners.get(route as string)
      if (!listener) return
      listeners.delete(route as string)
      kill(listener.child)
      changed()
    },

    /** After a change of the code: a running command only knows the route and the events of its start */
    update(): void {
      const routes = options.routes()
      for (const [route, { status, args }] of [...listeners]) {
        const isGone = !Object.hasOwn(routes, route)
        if (!isGone && (status === 'failed' || routes[route]!.join() === args.join())) continue
        cli.stop(route)
        if (!isGone) cli.start(route).catch(() => {})
      }
    },

    stopAll(): void {
      lastTrigger = undefined
      listeners.clear()
      children.forEach(kill)
      changed()
    },

    async trigger({ type, account }: { type?: unknown, account?: unknown }): Promise<void> {
      options.assertAllowed()
      if (typeof type !== 'string' || !/^[\w.[\]]+$/.test(type) || !options.events().includes(type)) throw new Error('Choose an event first.')
      // The select has an empty value for the platform
      const args = ['trigger', type]
      if (account) {
        if (!isAccountId(account) || !options.accounts().includes(account)) throw new Error('This account is not in the list.')
        args.push('--stripe-account', account)
      }
      if (lastTrigger?.status === 'running') return

      const current: CliTrigger = lastTrigger = { type, status: 'running' }
      options.onChange()
      let reason: string | undefined
      try {
        const program = await prepare()
        if (lastTrigger !== current) return
        const { child, closed } = launch(program, args)
        let isLate = false
        const timer = setTimeout(() => {
          isLate = true
          kill(child)
        }, TRIGGER_TIMEOUT)
        reason = await closed
        clearTimeout(timer)
        if (isLate) reason = `The Stripe CLI did not finish within ${TRIGGER_TIMEOUT / 1000} seconds, so it was stopped.`
      }
      catch (error) {
        reason = messageOf(error)
      }
      const status = reason ? 'failed' : 'done'
      if (![...listeners.values()].some(listener => forwards(listener, type, account))) reason ??= 'No running command above forwards this event. It only arrives when stripe listen does it in your own terminal.'
      Object.assign(current, { status, reason })
      options.onChange()
    },
  }
  return cli
}

export type Cli = ReturnType<typeof createCli>
