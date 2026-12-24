import type Stripe from 'stripe'
import { logHookError } from './adapter'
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

/** Where the DevTools listen. Only the dev server sets it */
export function devtoolsSink(): ((message: object) => void) | undefined {
  return (globalThis as Record<symbol, unknown>)[Symbol.for('@shooteger/nuxt-stripe:devtools')] as ReturnType<typeof devtoolsSink>
}

type Hook = (payload: unknown) => unknown

/** The part of `hookable` that the adapters use. The typed hooks only exist in apps that use this module */
export interface Hooks {
  callHook(name: string, payload: unknown): unknown
  callHookWith?(caller: (hooks: Hook[]) => void, name: string, payload: unknown): void
}

/** Runs the handlers in the same tick. A handler that fails is logged */
export function callHookSync(hooks: Hooks, name: string, payload: unknown): void {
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

const lastLogs = new Map<StripeErrorCode, number>()

/** For what anybody can cause with a request: at most one line per minute for each code */
export function logRarely(level: 'warn' | 'error', code: StripeErrorCode, message: string): void {
  const now = Date.now()
  if (now - (lastLogs.get(code) ?? -Infinity) < 60_000) return
  lastLogs.set(code, now)
  console[level](message)
}

/** Reads at most `maxBytes`. `undefined`: something else has read the body, or the client is gone */
export async function readStream(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | 'too-large' | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    const reader = stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return concat(chunks, size)
      size += value.byteLength
      if (size > maxBytes) return 'too-large'
      chunks.push(value)
    }
  }
  catch {
    return undefined
  }
}

export function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
