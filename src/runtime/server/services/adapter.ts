import type { RequestEvent } from 'nuxt/schema'
import { getRequestHeader, getRequestURL, isNuxtError, useRuntimeConfig, useServerHooks } from 'nuxt/server'
import { logHookError } from '../adapter'
import type { ServerAdapter } from '../adapter'

// The hooks of this module are only typed in apps that use it
const hooks = () => useServerHooks() as unknown as { callHook(name: string, payload: unknown): Promise<void> | void }

export const adapter: ServerAdapter<RequestEvent> = {
  config: () => useRuntimeConfig(),
  rawBody() {
    throw new Error('not implemented')
  },
  header: (event, name) => getRequestHeader(event, name),
  method: event => event.req.method,
  path: event => getRequestURL(event).pathname,
  isHttpError: error => isNuxtError(error),
  callHookSync(name, payload) {
    try {
      Promise.resolve(hooks().callHook(name, payload)).catch(error => logHookError(name, error))
    }
    catch (error) {
      logHookError(name, error)
    }
  },
  async callHook(name, payload) {
    try {
      await hooks().callHook(name, payload)
    }
    catch (error) {
      logHookError(name, error)
    }
  },
}
