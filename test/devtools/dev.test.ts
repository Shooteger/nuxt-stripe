import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockStripeEvent, signStripeEvent } from '../../src/test-utils'

const root = fileURLToPath(new URL('../..', import.meta.url))
const fixture = fileURLToPath(new URL('fixture', import.meta.url))
const TEST_KEY = 'sk_test_abcdefghijklmnopqrstuvwx'
const LIVE_KEY = 'sk_live_abcdefghijklmnopqrstuvwx'

let child: ChildProcess | undefined
let output = ''

const nuxi = (args: string[], env?: Record<string, string>) => run([join(root, 'node_modules/nuxt/bin/nuxt.mjs'), ...args], env)

function run(args: string[], env: Record<string, string> = {}) {
  output = ''
  child = spawn(process.execPath, args, {
    cwd: root,
    // Its own group, because the dev server has child processes
    detached: true,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NUXT_TELEMETRY_DISABLED: '1', NO_COLOR: '1', ...env },
  })
  child.stdout!.on('data', chunk => output += chunk)
  child.stderr!.on('data', chunk => output += chunk)
  return new Promise<number | null>(resolve => child!.on('close', resolve))
}

afterEach(() => {
  if (child?.exitCode === null) process.kill(-child.pid!)
})

async function freePort() {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise(resolve => server.close(resolve))
  return port
}

/** Starts the dev server and returns a client for its MCP route */
async function dev(env: Record<string, string>) {
  const url = `http://127.0.0.1:${await freePort()}`
  void nuxi(['dev', fixture, '--host', '127.0.0.1', '--port', new URL(url).port], env)

  const send = (method: string, params: object, headers: Record<string, string> = { origin: url }) => fetch(`${url}/__devtools/__mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const call = async (method: string, params: object) => JSON.parse(/^data: (.*)$/m.exec(await (await send(method, params)).text())![1]!).result
  const config = async () => JSON.parse((await call('tools/call', { name: 'nuxt-stripe_config', arguments: {} })).content[0].text)
  const tools = async () => (await call('tools/list', {})).tools.map((tool: { name: string }) => tool.name) as string[]

  await vi.waitFor(async () => {
    await fetch(url)
    if ((await config()).mode === 'starting') throw new Error(output)
  }, { timeout: 60_000, interval: 250 })
  return { call, send, config, tools }
}

describe('DevTools', { timeout: 90_000 }, () => {
  it('lets agents of this machine read the config and send events with a test key', async () => {
    const { send, config, tools } = await dev({ NUXT_STRIPE_SECRET_KEY: TEST_KEY, NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: 'whsec_platform_secret' })

    const report = await config()
    expect(report).toMatchObject({ mode: 'test', webhookSecrets: { platform: 'set' }, trigger: 'possible' })
    expect(JSON.stringify(report)).not.toMatch(/sk_test|uvwx|platform_secret/)
    await vi.waitFor(async () => expect(await tools()).toContain('nuxt-stripe_trigger'))

    // Pages of other sites, also with a name that looks like this machine
    for (const headers of [{ origin: 'https://example.com' }, { origin: 'http://127.0.0.1.example.com' }, { origin: 'null' }, {}] as Record<string, string>[]) {
      expect((await send('tools/list', {}, headers)).status).toBe(403)
    }
    // A page of another port cannot send JSON without asking first, and gets no permission
    expect((await send('tools/list', {}, { 'origin': 'http://127.0.0.1:1', 'content-type': 'text/plain' })).status).toBe(415)
  })

  it('warns about a secret key with other text around it', async () => {
    const { config } = await dev({ NUXT_STRIPE_SECRET_KEY: `Bearer ${TEST_KEY}` })

    expect(await config()).toMatchObject({ mode: 'unknown', warnings: [{ code: 'NUXT_STRIPE_E002' }] })
  })

  it('sends a signed event to the webhook route and returns the result', async () => {
    const { call, tools } = await dev({ NUXT_STRIPE_SECRET_KEY: TEST_KEY, NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: 'whsec_platform_secret' })
    await vi.waitFor(async () => expect(await tools()).toContain('nuxt-stripe_trigger'))

    const { content } = await call('tools/call', { name: 'nuxt-stripe_trigger', arguments: { type: 'invoice.paid' } })
    expect(JSON.parse(content[0].text)).toMatchObject({ status: 200, outcome: 'handled' })
  })

  it.each([
    ['a live key in the environment', { NUXT_STRIPE_SECRET_KEY: LIVE_KEY }, 'the server uses a live key'],
    ['no authorization', { NUXT_STRIPE_SECRET_KEY: TEST_KEY, VITE_DEVTOOLS_DISABLE_CLIENT_AUTH: 'true' }, 'the authorization of the DevTools is turned off'],
  ])('offers no trigger tool with %s', async (_, env, reason) => {
    const { config, tools } = await dev(env as Record<string, string>)

    await vi.waitFor(() => expect(output).toContain(`not send any, because ${reason}`))
    expect(await config()).toMatchObject({ trigger: `not possible, because ${reason}` })
    expect(await tools()).toContain('nuxt-stripe_webhooks')
    expect(await tools()).not.toContain('nuxt-stripe_trigger')
  })

  it('is not part of a production build', async () => {
    expect(await nuxi(['build', fixture]), output).toBe(0)

    const dir = join(fixture, '.output')
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(file => /\.(?:m?js|map|json|html)$/.test(file) && !file.includes('node_modules'))
    const content = files.map(file => readFileSync(join(dir, file), 'utf8')).join('\n')
    expect(content).toContain('stripe')
    expect(content).not.toMatch(/__NUXT_STRIPE_DEVTOOLS__|BroadcastChannel|setupDevtoolsChannel|listenSecrets|listenSource/)

    // Even with a secret of the Stripe CLI in the place where the dev server has it
    const preload = join(dir, 'cli-secret.cjs')
    writeFileSync(preload, `globalThis[Symbol.for('@shooteger/nuxt-stripe:devtools')] = Object.assign(() => {}, { listen: { secrets: () => ['whsec_cli'], source: () => 'platform' } })`)
    const port = String(await freePort())
    const url = `http://127.0.0.1:${port}/api/stripe/webhook`
    void run(['--require', preload, join(dir, 'server/index.mjs')], { NITRO_HOST: '127.0.0.1', NITRO_PORT: port, NUXT_STRIPE_SECRET_KEY: TEST_KEY, NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: 'whsec_platform_secret' })
    const send = async (secret: string) => (await fetch(url, { method: 'POST', ...await signStripeEvent(mockStripeEvent('invoice.paid'), secret) })).status
    await vi.waitFor(async () => expect(await send('whsec_platform_secret')).toBe(200), { timeout: 20_000, interval: 100 })
    expect(await send('whsec_cli')).toBe(400)
  })
})
