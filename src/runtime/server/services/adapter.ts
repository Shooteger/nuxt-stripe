import type { RequestEvent } from 'nuxt/schema'
import { getRequestHeader, getRequestURL, isNuxtError, useRuntimeConfig, useServerHooks } from 'nuxt/server'
import { logHookError } from '../adapter'
import type { ServerAdapter } from '../adapter'
import { callHookSync, readStream } from '../core'
import type { Hooks } from '../core'

const hooks = () => useServerHooks() as unknown as Hooks

export const adapter: ServerAdapter<RequestEvent> = {
  config: () => useRuntimeConfig(),
  async rawBody({ req }, maxBytes) {
    if (Number(req.headers.get('content-length')) > maxBytes) return 'too-large'
    return req.body ? readStream(req.body, maxBytes) : undefined
  },
  header: (event, name) => getRequestHeader(event, name),
  method: event => event.req.method,
  path: event => getRequestURL(event).pathname,
  isHttpError: error => isNuxtError(error),
  callHookSync: (name, payload) => callHookSync(hooks(), name, payload),
  async callHook(name, payload) {
    try {
      await hooks().callHook(name, payload)
    }
    catch (error) {
      logHookError(name, error)
    }
  },
}
