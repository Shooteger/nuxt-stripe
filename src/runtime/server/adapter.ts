import { describeCause } from '../errors'
import type { StripeClientHook, StripeRequestEvent } from '../types'

/**
 * What differs between the server runtimes. `services/adapter.ts` implements it with `nuxt/server`,
 * `legacy/adapter.ts` with h3 v1 and nitropack. All other files in this folder only use this interface.
 */
export interface ServerAdapter<E extends StripeRequestEvent = StripeRequestEvent> {
  /** Nitro 2 applies the env per event (Cloudflare bindings), `nuxt/server` has one config */
  config(event?: E): unknown
  /** Reads at most `maxBytes` and stops there */
  rawBody(event: E, maxBytes: number): Promise<Uint8Array | 'too-large' | undefined>
  header(event: E, name: string): string | undefined
  method(event: E): string
  /** Pathname without the query */
  path(event: E): string
  /** An error made by `createError` or `HTTPError` */
  isHttpError(error: unknown): boolean
  /** Runs all handlers in the same tick */
  callHookSync(name: 'stripe:client', payload: StripeClientHook): void
  /** Never rejects: a failing hook is logged, not passed on */
  callHook(name: 'stripe:request' | 'stripe:webhook' | 'stripe:webhook:error', payload: unknown): Promise<void>
}

export function logHookError(name: string, error: unknown): void {
  console.error(`[@shooteger/nuxt-stripe] A handler of the hook ${name} failed. ${describeCause(error)}`)
}
