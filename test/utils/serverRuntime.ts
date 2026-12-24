import { vi } from 'vitest'

// What the server files import from their runtime, for unit tests. `nuxt/server` is the real module,
// only the config is replaced. `nitropack/runtime` only exists inside of a Nitro build:
//
//   vi.mock('nuxt/server', async original => mockNuxtServer(await original()))
//   vi.mock('nitropack/runtime', async () => (await import('../utils/serverRuntime')).nitropackRuntime)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Hook = (payload: any) => unknown

const nitroHooks = new Map<string, Hook[]>()
let nuxtHooks: { hook(name: string, handler: Hook): () => void } | undefined
let unregister: (() => void)[] = []

export const runtime = {
  config: {} as Record<string, unknown>,
  /** The arguments of `useRuntimeConfig` */
  configReads: { nuxt: [] as unknown[][], nitro2: [] as unknown[][] },
  /** Nuxt 5 with nitropack: `nuxt/server` has the hooks of Nitro 2 */
  isNuxtOnNitro2: false,
  /** Asks the server for its hooks */
  hooksOf: <T>(server: () => T): T => server(),
  hook(name: string, handler: Hook): void {
    nitroHooks.set(name, [...(nitroHooks.get(name) ?? []), handler])
    if (nuxtHooks) unregister.push(nuxtHooks.hook(name, handler))
  },
  reset(): void {
    runtime.config = {}
    runtime.configReads = { nuxt: [], nitro2: [] }
    nitroHooks.clear()
    unregister.forEach(remove => remove())
    unregister = []
  },
}

export function mockNuxtServer(original: typeof import('nuxt/server')): object {
  nuxtHooks = original.useServerHooks() as unknown as typeof nuxtHooks
  return {
    ...original,
    useServerHooks: () => runtime.isNuxtOnNitro2 ? nitropackRuntime.useNitroApp().hooks : runtime.hooksOf(original.useServerHooks),
    useRuntimeConfig: (...args: unknown[]) => {
      runtime.configReads.nuxt.push(args)
      return runtime.config
    },
  }
}

export const nitropackRuntime = {
  useRuntimeConfig: (...args: unknown[]) => {
    runtime.configReads.nitro2.push(args)
    return runtime.config
  },
  // Like hookable: `callHook` starts in a later tick, `callHookWith` right away
  useNitroApp: () => runtime.hooksOf(() => ({
    hooks: {
      async callHook(name: string, payload: unknown) {
        await Promise.resolve()
        for (const handler of nitroHooks.get(name) ?? []) await handler(payload)
      },
      callHookWith: (caller: (hooks: Hook[], args: unknown[]) => unknown, name: string, ...args: unknown[]) =>
        caller([...(nitroHooks.get(name) ?? [])], args),
    },
  })),
}

/** Everything the server side has logged, as one text */
export function spyOnLogs(): () => string {
  const spies = (['log', 'info', 'warn', 'error'] as const).map(level => vi.spyOn(console, level).mockImplementation(() => {}))
  return () => spies.flatMap(spy => spy.mock.calls).map(args => args.map(String).join(' ')).join('\n')
}
