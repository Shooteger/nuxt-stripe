import { fileURLToPath } from 'node:url'
import { BroadcastChannel } from 'node:worker_threads'
import { loadNuxt } from '@nuxt/kit'
import type { Nuxt, NuxtConfig } from '@nuxt/schema'
import { afterEach, expect, it, vi } from 'vitest'
import type { StripeDevtoolsRequest } from '../../src/runtime/server/devtools'
import { installFakeCli, isRunning } from '../utils/stripeCli'

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url))
const handler = path('fixture/server/api/stripe/webhook.post.ts')

let nuxt: Nuxt | undefined
let server: BroadcastChannel | undefined
const fake = installFakeCli()

afterEach(async () => {
  await nuxt?.close()
  server?.close()
  vi.unstubAllEnvs()
  fake.remove()
})

it('ends the Stripe CLI when the server reports a live key, and starts it only for a real address', async () => {
  vi.stubEnv('PATH', fake.path)
  // Set by the module
  vi.stubEnv('__NUXT_STRIPE_DEVTOOLS__', '')
  nuxt = await loadNuxt({
    cwd: path('../fixtures/bare'),
    dev: true,
    ready: true,
    overrides: {
      modules: [path('../../src/module.ts')],
      devtools: { enabled: false },
      serverHandlers: [{ route: '/webhook', handler }, { route: '/:tenant/webhook', handler }],
    } as NuxtConfig,
  })

  const clicks = new Map<string, (input: object) => Promise<void>>()
  await nuxt.callHook('listen', { address: () => ({ address: '127.0.0.1', family: 'IPv4', port: 1 }) } as never, {})
  const devtools = {
    createJsonRenderer: () => ({ updateSpec: () => {} }),
    docks: { register: () => {} },
    rpc: { register: ({ name, handler }: { name: string, handler: (input: object) => Promise<void> }) => clicks.set(name, handler) },
    agent: { registerTool: () => ({ unregister: () => {} }) },
    viteConfig: { server: {} },
  }
  // A hook of @nuxt/devtools, which Nuxt has no type for
  await nuxt.callHook('devtools:ready' as 'listen', devtools as never, {})

  server = new BroadcastChannel(process.env.__NUXT_STRIPE_DEVTOOLS__!)
  let secrets: string[] | undefined
  server.onmessage = (event) => {
    const message = (event as { data: StripeDevtoolsRequest }).data
    if (message.kind === 'listen') secrets = message.secrets
    if (message.kind === 'key') server!.postMessage({ v: 1, kind: 'answer', id: message.id, key: 'sk_test_abcdefghijklmnopqrstuvwx' })
  }
  const report = (mode: string) => server!.postMessage({ v: 1, kind: 'config', at: 1, mode, isWrongKey: false, secretNames: [], maskedKeys: {}, stripeVersion: '1', apiVersion: '1' })
  const start = (route: string) => clicks.get('nuxt-stripe:cli-start')!({ route })

  report('test')
  await vi.waitFor(() => start('/webhook'))
  await vi.waitFor(() => expect(secrets).toHaveLength(1))
  await expect(start('/:tenant/webhook')).rejects.toThrow('not a webhook route')

  report('live')
  await vi.waitFor(() => expect(secrets).toEqual([]))
  await vi.waitFor(() => expect(isRunning(fake.calls()[0]!.pid)).toBe(false))
  await expect(start('/webhook')).rejects.toThrow('live key')
  expect(fake.calls()).toHaveLength(1)
})
