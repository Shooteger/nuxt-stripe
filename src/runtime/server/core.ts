import type Stripe from 'stripe'
import { logHookError } from './adapter'
import { NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'

// What the files of the server side share, without an import from a server runtime. Nuxt 5 (and
// Nuxt 4 with Nitro 3) runs the files in `services/`, which import from `nuxt/server`. Nitro 2 runs
// the ones in `legacy/`, which import from `nitropack/runtime`. Both pass their adapter to this code.
// The startup check is in guard.ts.

export type StripeOptions = NonNullable<ConstructorParameters<typeof Stripe>[1]>

export interface PrivateStripeConfig {
  secretKey?: string
  options?: StripeOptions
  webhookSecrets?: Record<string, unknown>
}

/** For the events of a `stripe listen` that runs in the DevTools. The CLI signs all of them with one secret */
export interface DevtoolsListen {
  secrets(): string[]
  /** The name that the secret of the event would have without the CLI. `names` are the ones the route accepts */
  source(event: { account?: unknown, context?: unknown }, names: readonly string[]): string
}

export interface DevtoolsSink {
  (message: object): void
  listen?: DevtoolsListen
  close?: () => void
}

/** Where the DevTools listen. Only the dev server sets it */
export function devtoolsSink(): DevtoolsSink | undefined {
  return (globalThis as Record<symbol, unknown>)[Symbol.for('@shooteger/nuxt-stripe:devtools')] as DevtoolsSink | undefined
}

type Hook = (payload: unknown) => unknown

/** The part of `hookable` that the adapters use. The typed hooks only exist in apps that use this module */
export interface Hooks {
  callHook(name: string, payload: unknown): unknown
  callHookWith?(caller: (hooks: Hook[]) => void, name: string, payload: unknown): void
}

/** Runs the handlers in the same tick. A handler that fails is logged */
export function callHookSync(getHooks: () => Hooks, name: string, payload: unknown): void {
  let hooks: Hooks
  try {
    hooks = getHooks()
  }
  catch (cause) {
    // The files of the server still load, and Nitro creates its app after them
    throw new NuxtStripeError('NUXT_STRIPE_E025', undefined, { cause })
  }

  const call = (handler: Hook) => {
    try {
      Promise.resolve(handler(payload)).catch(error => logHookError(name, error))
    }
    catch (error) {
      logHookError(name, error)
    }
  }
  // With Nitro 2, `callHook` starts in a later tick. The hooks of Nitro 3 have no `callHookWith`:
  // there `callHook` starts right away, and only waits after a handler that returns a promise
  if (hooks.callHookWith) hooks.callHookWith(handlers => handlers.forEach(call), name, payload)
  else call(() => hooks.callHook(name, payload))
}

// The sender chooses the path of a route like `[tenant].post.ts`
const MAX_LOGGED_ROUTES = 20
const lastLogs = new Map<StripeErrorCode, Map<string, number>>()

/** For what anybody can cause with a request: per minute one line for each code and route, and a limited number of routes */
export function logRarely(level: 'warn' | 'error', code: StripeErrorCode, route: string, message: string): void {
  const now = Date.now()
  const routes = lastLogs.get(code) ?? new Map<string, number>()
  lastLogs.set(code, routes)
  for (const [logged, at] of routes) {
    if (now - at >= 60_000) routes.delete(logged)
  }
  if (routes.has(route) || routes.size >= MAX_LOGGED_ROUTES) return
  routes.set(route, now)
  console[level](message)
}

/** Reads at most `maxBytes`. `undefined`: something else has read the body, or the client is gone */
export async function readStream(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | 'too-large' | undefined> {
  const body = createBuffer(maxBytes)
  try {
    const reader = stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return body.read()
      if (!body.add(value)) return 'too-large'
    }
  }
  catch {
    return undefined
  }
}

/** Copies each chunk at once: a list of chunks with one byte each needs 200 times the memory of the body */
export function createBuffer(maxBytes: number) {
  let bytes = new Uint8Array(65_536)
  let size = 0
  return {
    /** Returns false when the body gets too large */
    add(chunk: Uint8Array): boolean {
      const end = size + chunk.byteLength
      if (end > maxBytes) return false
      if (end > bytes.length) {
        const larger = new Uint8Array(Math.max(end, 2 * bytes.length))
        larger.set(bytes)
        bytes = larger
      }
      bytes.set(chunk, size)
      size = end
      return true
    },
    read: () => bytes.subarray(0, size),
  }
}
