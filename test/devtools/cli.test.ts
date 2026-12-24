import { mkdirSync } from 'node:fs'
import { delimiter, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCli, findCli } from '../../src/devtools/cli'
import { installFakeCli, isRunning } from '../utils/stripeCli'
import type { FakeCliMode } from '../utils/stripeCli'

const KEY = 'sk_test_abcdefghijklmnopqrstuvwx'
const ARGS = ['listen', '--events', 'invoice.paid', '--forward-to', 'http://localhost:1/api/webhook']

let fake: ReturnType<typeof installFakeCli>
let stopAll = () => {}

beforeEach(() => {
  fake = installFakeCli()
  vi.stubEnv('PATH', fake.path)
})
afterEach(() => {
  vi.useRealTimers()
  stopAll()
  vi.unstubAllEnvs()
  fake.remove()
})

function create({ mode = 'ok', key = KEY, isAllowed = () => true }: { mode?: FakeCliMode, key?: string | Promise<string>, isAllowed?: () => boolean } = {}) {
  fake.setMode(mode)
  const sent: string[][] = []
  const routes: Record<string, string[]> = { '/api/webhook': ARGS, '/api/other': ARGS }
  const cli = createCli({
    assertAllowed: () => {
      if (!isAllowed()) throw new Error('Not possible, because of a test.')
    },
    key: async () => key,
    routes: () => routes,
    events: () => ['invoice.paid', 'bad event', '--live'],
    accounts: () => ['acct_1'],
    onChange: () => {},
    onSecrets: secrets => sent.push(secrets),
  })
  stopAll = cli.stopAll
  const status = (status: string | undefined, route = '/api/webhook') => vi.waitFor(() => {
    expect(cli.listener(route)?.status, cli.listener(route)?.reason).toBe(status)
    return cli.listener(route)?.reason ?? ''
  }, { timeout: 10_000 })
  return { cli, sent, status, routes }
}

describe('stripe listen', () => {
  it('starts one process with a fixed command and hands over its secret until it is stopped', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:password@localhost')
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', KEY)
    vi.stubEnv('STRIPE_API_KEY', 'sk_live_abcdefghijklmnopqrstuvwx')
    const { cli, sent, status } = create()
    // The second click comes while the first one still starts
    await Promise.all([cli.start('/api/webhook'), cli.start('/api/webhook')])
    await status('listening')
    await cli.start('/api/webhook')

    expect(cli.secrets()).toEqual([expect.stringMatching(/^whsec_[a-f0-9]{64}$/)])
    expect(sent.at(-1)).toEqual(cli.secrets())
    expect(cli.listener('/api/webhook')).toEqual({ status: 'listening' })
    expect(fake.calls()).toHaveLength(1)
    const [{ pid, args, env }] = fake.calls() as [ReturnType<typeof fake.calls>[0]]
    // The key is not an argument, everybody on the machine can see those
    expect(args).toEqual(ARGS)
    expect(env.STRIPE_API_KEY).toBe(KEY)
    expect(env).not.toHaveProperty('DATABASE_URL')
    expect(env).not.toHaveProperty('NUXT_STRIPE_SECRET_KEY')

    cli.stop('/api/webhook')
    expect(sent.at(-1)).toEqual([])
    expect(cli.listener('/api/webhook')).toBeUndefined()
    await vi.waitFor(() => expect(isRunning(pid)).toBe(false))
  })

  it('has one process for each route and keeps the secret while one is left', async () => {
    const { cli, status } = create()
    await Promise.all([cli.start('/api/webhook'), cli.start('/api/other')])
    await Promise.all([status('listening'), status('listening', '/api/other')])
    expect(cli.secrets()).toHaveLength(1)

    cli.stop('/api/webhook')
    expect(cli.secrets()).toHaveLength(1)
    cli.stop('/api/other')
    expect(cli.secrets()).toEqual([])
  })

  it.each([
    ['a live key', 'sk_live_abcdefghijklmnopqrstuvwx'],
    ['a restricted live key', 'rk_live_abcdefghijklmnopqrstuvwx'],
    ['an organization key', 'sk_org_test_abcdefghijklmnopqrstuvwx'],
    ['a publishable key', 'pk_test_abcdefghijklmnopqrstuvwx'],
    ['no key', ''],
  ])('does not start with %s', async (_, key) => {
    const { cli, status } = create({ key })
    await cli.start('/api/webhook')

    expect(await status('failed')).toContain('needs a secret key')
    expect(fake.calls()).toEqual([])
  })

  it('starts nothing for a route it does not know, or when the panel is read only', async () => {
    const { cli } = create()
    for (const route of ['/api/admin', '--live', 'constructor', ['/api/webhook'], undefined]) {
      await expect(cli.start(route)).rejects.toThrow('not a webhook route')
    }
    const readOnly = create({ isAllowed: () => false }).cli
    await expect(readOnly.start('/api/webhook')).rejects.toThrow('Not possible')
    await expect(readOnly.trigger({ type: 'invoice.paid' })).rejects.toThrow('Not possible')
    expect(fake.calls()).toEqual([])
  })

  it('does not start after a stop that came first', async () => {
    let answer!: (key: string) => void
    const { cli, status } = create({ key: new Promise(resolve => answer = resolve) })
    const start = cli.start('/api/webhook')
    cli.stop('/api/webhook')
    answer(KEY)
    await start
    // A process needs some time until it is in the list of calls
    await cli.start('/api/other')
    await status('listening', '/api/other')

    expect(cli.listener('/api/webhook')).toBeUndefined()
    expect(fake.calls()).toHaveLength(1)
  })

  it.each(['the panel gets read only', 'Nuxt ends'])('starts nothing when %s while it waits for the key', async (what) => {
    let answer!: (key: string) => void
    let isAllowed = true
    const { cli } = create({ key: new Promise(resolve => answer = resolve), isAllowed: () => isAllowed })
    const trigger = cli.trigger({ type: 'invoice.paid' })
    if (what === 'Nuxt ends') cli.stopAll()
    else isAllowed = false
    answer(KEY)
    await trigger
    // A process needs some time until it is in the list of calls
    isAllowed = true
    await cli.trigger({ type: 'invoice.paid', account: 'acct_1' })

    expect(fake.calls().map(({ args }) => args.at(-1))).toEqual(['acct_1'])
  })

  it('finds the program only in absolute folders of PATH', async () => {
    const { cli, status } = create()
    mkdirSync(join(fake.path, 'other/stripe'), { recursive: true })
    vi.stubEnv('PATH', [join(fake.path, 'other'), fake.path].join(delimiter))
    expect(findCli()).toBe(join(fake.path, 'stripe'))
    vi.stubEnv('PATH', `.:bin::${relative(process.cwd(), fake.path)}`)
    expect(findCli()).toBeUndefined()

    await cli.start('/api/webhook')
    expect(await status('failed')).toContain('not installed')
  })

  it('explains a refused key without printing it, and can start again', async () => {
    const { cli, status } = create({ mode: 'refused' })
    await cli.start('/api/webhook')

    const reason = await status('failed')
    expect(reason).toContain('did not accept the key')
    expect(reason).toContain('Invalid API Key provided: sk_***')
    expect(reason).not.toContain('abcdef')

    fake.setMode('ok')
    await cli.start('/api/webhook')
    await status('listening')
  })

  it('forgets the secret when the process stops by itself, and does not show it', async () => {
    const { cli, sent, status } = create({ mode: 'crash' })
    await cli.start('/api/webhook')
    await status('listening')

    const reason = await status('failed')
    expect(sent.at(-1)).toEqual([])
    expect(reason).toContain('connection lost, secret was whsec_***')
    expect(reason).not.toMatch(/[a-f0-9]{20}/)
  })

  it('does not show the end of a secret when its start is cut off', async () => {
    const { cli, status } = create({ mode: 'long' })
    await cli.start('/api/webhook')

    expect(await status('failed')).toBe('The Stripe CLI stopped with exit code 1.')
  })

  it('reads a very long output to its end', async () => {
    const { cli, status } = create({ mode: 'noisy' })
    await cli.start('/api/webhook')
    await status('listening')

    expect(cli.secrets()).toEqual([expect.stringMatching(/^whsec_[a-f0-9]{64}$/)])
  })

  it('stops a process that never prints a secret', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { cli } = create({ mode: 'silent' })
    await cli.start('/api/webhook')
    vi.advanceTimersByTime(30_000)

    expect(cli.listener('/api/webhook')).toMatchObject({ status: 'failed', reason: expect.stringContaining('did not print a signing secret') })
    vi.useRealTimers()
    await vi.waitFor(() => {
      for (const { pid } of fake.calls()) expect(isRunning(pid)).toBe(false)
    })
  })

  it('ends the program behind the script of the npm package', async () => {
    const { cli, status } = create({ mode: 'npm' })
    await cli.start('/api/webhook')
    await status('listening')
    cli.stop('/api/webhook')

    await vi.waitFor(() => expect(isRunning(fake.calls()[0]!.pid)).toBe(false))
  })

  it('starts again with the new events of a route, and ends for a route that is gone', async () => {
    const { cli, routes, status } = create()
    await Promise.all([cli.start('/api/webhook'), cli.start('/api/other')])
    await Promise.all([status('listening'), status('listening', '/api/other')])
    cli.update()
    await cli.start('/api/webhook')
    expect(fake.calls()).toHaveLength(2)

    const args = routes['/api/webhook'] = ['listen', '--all-snapshot', '--forward-to', 'http://localhost:1/api/webhook']
    delete routes['/api/other']
    cli.update()
    expect(cli.listener('/api/other')).toBeUndefined()
    await status('listening')
    expect(fake.calls()[2]!.args).toEqual(args)
    await vi.waitFor(() => expect(fake.calls().map(({ pid }) => isRunning(pid))).toEqual([false, false, true]))
  })

  it('does not start a failed one again after a change', async () => {
    const { cli, routes, status } = create({ mode: 'refused' })
    await cli.start('/api/webhook')
    await status('failed')
    routes['/api/webhook'] = ['listen', '--all-snapshot']
    cli.update()

    expect(cli.listener('/api/webhook')).toMatchObject({ status: 'failed' })
  })

  it('leaves no listener on this process', async () => {
    const listeners = () => ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP'].flatMap(event => process.listeners(event as 'exit'))
    // The process of an earlier test can still end
    const before = listeners()
    const { cli, status } = create()
    await cli.start('/api/webhook')
    await status('listening')
    const added = listeners().filter(listener => !before.includes(listener))
    expect(added).toHaveLength(4)
    cli.stop('/api/webhook')

    await vi.waitFor(() => expect(listeners().filter(listener => added.includes(listener))).toEqual([]))
  })

  it('ends a process that ignores the first signal', async () => {
    const { cli, status } = create({ mode: 'stubborn' })
    await cli.start('/api/webhook')
    await status('listening')
    cli.stopAll()
    // At once, not only when the process has ended
    expect(cli.secrets()).toEqual([])

    await vi.waitFor(() => expect(isRunning(fake.calls()[0]!.pid)).toBe(false), { timeout: 5000 })
  })

  it.each(['ok', 'npm'] as const)('ends the process with this one, and does not keep a signal from ending it (%s)', async (mode) => {
    const listeners = process.listeners('SIGTERM')
    process.removeAllListeners('SIGTERM')
    const realKill = process.kill.bind(process)
    const kill = vi.spyOn(process, 'kill')
    const { cli, status } = create({ mode })
    await cli.start('/api/webhook')
    await status('listening')
    kill.mockImplementation((pid, signal) => pid === process.pid || realKill(pid, signal))
    process.emit('SIGTERM')
    const calls = kill.mock.calls.slice()
    kill.mockRestore()
    for (const listener of listeners) process.on('SIGTERM', listener)

    expect(calls).toContainEqual([process.pid, 'SIGTERM'])
    await vi.waitFor(() => expect(isRunning(fake.calls()[0]!.pid)).toBe(false))
    await status('failed')
    expect(process.listeners('SIGTERM')).toEqual(listeners)
  })
})

describe('stripe trigger', () => {
  it('runs for an event and an account of the lists', async () => {
    const { cli } = create()
    await Promise.all([cli.trigger({ type: 'invoice.paid', account: 'acct_1' }), cli.trigger({ type: 'invoice.paid', account: '' })])
    expect(cli.lastTrigger).toMatchObject({ type: 'invoice.paid', status: 'done' })
    await cli.trigger({ type: 'invoice.paid', account: '' })

    expect(fake.calls().map(({ args }) => args)).toEqual([
      ['trigger', 'invoice.paid', '--stripe-account', 'acct_1'],
      ['trigger', 'invoice.paid'],
    ])
  })

  it.each([
    [{ type: 'charge.failed' }, 'Choose an event'],
    // In the list, but not a name of an event
    [{ type: 'bad event' }, 'Choose an event'],
    [{ type: '--live' }, 'Choose an event'],
    [{ type: ['invoice.paid'] }, 'Choose an event'],
    [{ type: 'invoice.paid', account: 'acct_2' }, 'not in the list'],
    [{ type: 'invoice.paid', account: '--live' }, 'not in the list'],
    [{ type: 'invoice.paid', account: ['acct_1'] }, 'not in the list'],
  ])('refuses %j', async (input, message) => {
    const { cli } = create()

    await expect(cli.trigger(input)).rejects.toThrow(message)
    expect(fake.calls()).toEqual([])
  })

  it('says when no running command forwards the event', async () => {
    const { cli, routes, status } = create()
    const forwards = async (account?: string) => {
      await cli.trigger({ type: 'invoice.paid', account })
      expect(cli.lastTrigger!.status).toBe('done')
      return !cli.lastTrigger!.reason
    }
    expect(await forwards()).toBe(false)

    for (const [args, platform, connect] of [
      [ARGS, true, true],
      [['listen', '--events', 'charge.failed', '--forward-to', 'http://localhost:1/api/webhook'], false, false],
      [['listen', '--all-snapshot', '--forward-connect-to', 'http://localhost:1/api/webhook'], false, true],
    ] as const) {
      routes['/api/webhook'] = [...args]
      cli.stop('/api/webhook')
      await cli.start('/api/webhook')
      await status('listening')
      expect([await forwards(), await forwards('acct_1')], args.join(' ')).toEqual([platform, connect])
    }
  })

  it('stops a process that does not end', async () => {
    const { cli } = create({ mode: 'silent' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const trigger = cli.trigger({ type: 'invoice.paid' })
    await vi.waitFor(() => expect(fake.calls()).toHaveLength(1))
    vi.advanceTimersByTime(60_000)
    await trigger

    expect(cli.lastTrigger).toMatchObject({ status: 'failed', reason: expect.stringContaining('did not finish within 60 seconds') })
    expect(isRunning(fake.calls()[0]!.pid)).toBe(false)
  })

  it('reports why it failed', async () => {
    const { cli } = create({ mode: 'refused' })
    await cli.trigger({ type: 'invoice.paid' })

    expect(cli.lastTrigger).toMatchObject({ status: 'failed', reason: expect.stringContaining('did not accept the key') })
  })
})
