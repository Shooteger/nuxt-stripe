import { getRequestHeader, isError } from 'h3'
import type { H3Event } from 'h3'
import { useNitroApp, useRuntimeConfig } from 'nitropack/runtime'
import { logHookError } from '../adapter'
import type { ServerAdapter } from '../adapter'

type Hook = (payload: unknown) => unknown

// The hooks of this module are only typed in apps that use it
interface Hooks {
  callHook(name: string, payload: unknown): Promise<unknown>
  callHookWith(caller: (hooks: Hook[], args: [unknown]) => void, name: string, payload: unknown): void
}

const hooks = () => useNitroApp().hooks as unknown as Hooks

export const adapter: ServerAdapter<H3Event> = {
  config: event => useRuntimeConfig(event),
  rawBody() {
    throw new Error('not implemented')
  },
  header: (event, name) => getRequestHeader(event, name),
  method: event => event.method,
  path: event => event.path.split('?')[0]!,
  isHttpError: error => isError(error),
  callHookSync(name, payload) {
    // `callHook` runs the handlers in a later tick
    hooks().callHookWith((handlers, args) => {
      for (const handler of handlers) {
        try {
          Promise.resolve(handler(...args)).catch(error => logHookError(name, error))
        }
        catch (error) {
          logHookError(name, error)
        }
      }
    }, name, payload)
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
