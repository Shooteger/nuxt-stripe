import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, isProxy, nextTick, onMounted, reactive } from 'vue'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { useNuxtApp, useRuntimeConfig } from 'nuxt/app'
import { useClientStripe } from '../../src/runtime/composables/useClientStripe'

// Stand-in for the Stripe.js instance; a class like the real one, so identity checks are meaningful
class FakeStripe {
  constructor(public key: string, public options: Record<string, unknown> | undefined) {}
  elements() {
    return { owner: this }
  }
}

type Deferred = { resolve: (v: unknown) => void, reject: (e: unknown) => void }

const stripeJs = vi.hoisted(() => {
  const state = {
    // When true, calls stay pending until the test resolves them
    manual: false,
    pending: [] as Deferred[],
    loadStripe: vi.fn(),
  }
  return state
})

function defaultLoadStripe(key: string, options?: Record<string, unknown>) {
  const instance = new FakeStripe(key, options)
  if (!stripeJs.manual) return Promise.resolve(instance)
  return new Promise((resolve, reject) => {
    stripeJs.pending.push({ resolve: () => resolve(instance), reject })
  })
}

vi.mock('@stripe/stripe-js', () => ({
  loadStripe: (...args: unknown[]) => stripeJs.loadStripe(...args),
}))

const Harness = defineComponent({
  setup() {
    return useClientStripe()
  },
  render: () => h('div'),
})

async function mountHarness() {
  const wrapper = await mountSuspended(Harness)
  return wrapper.vm as unknown as ReturnType<typeof useClientStripe>
}

// Lets onMounted hooks, the dynamic import of @stripe/stripe-js and promise chains run
async function flush() {
  for (let i = 0; i < 3; i++) {
    await vi.dynamicImportSettled()
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
}

function stripeConfig() {
  return useRuntimeConfig().public.stripe as { publishableKey: string, options: Record<string, unknown>, manualClientLoad: boolean }
}

describe('useClientStripe', () => {
  let manualBefore: boolean

  beforeEach(() => {
    // The composable keeps its state on the Nuxt app, which all tests in this file share
    delete (useNuxtApp() as { _stripeClient?: unknown })._stripeClient
    stripeJs.manual = false
    stripeJs.pending = []
    stripeJs.loadStripe.mockReset()
    stripeJs.loadStripe.mockImplementation(defaultLoadStripe)
    manualBefore = stripeConfig().manualClientLoad
  })

  afterEach(() => {
    stripeConfig().manualClientLoad = manualBefore
    vi.restoreAllMocks()
  })

  describe('auto load (default)', () => {
    it('loads Stripe.js with the configured publishable key on mount', async () => {
      const composable = await mountHarness()
      await flush()

      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
      expect(stripeJs.loadStripe).toHaveBeenCalledWith('pk_test123', expect.anything())
      expect(composable.stripe).toBeInstanceOf(FakeStripe)
      expect(composable.isLoading).toBe(false)
    })

    it('shares one instance between components and loads Stripe.js only once', async () => {
      stripeJs.manual = true
      const a = await mountHarness()
      const b = await mountHarness()
      await flush()
      stripeJs.pending.forEach(p => p.resolve(undefined))
      await flush()

      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
      expect(a.stripe).toBeInstanceOf(FakeStripe)
      expect(a.stripe).toBe(b.stripe)
    })

    it('returns the same object from loadStripe() as it stores in the stripe ref (no reactive proxy)', async () => {
      const composable = await mountHarness()
      await flush()

      const returned = await composable.loadStripe()

      expect(isProxy(composable.stripe)).toBe(false)
      expect(returned).toBe(composable.stripe)
    })

    it('honours an explicit key/options (e.g. Stripe Connect stripeAccount) after the default instance is loaded', async () => {
      const composable = await mountHarness()
      await flush()
      const platform = composable.stripe

      const connected = await composable.loadStripe('pk_test123', { stripeAccount: 'acct_123' })

      expect(connected).not.toBe(platform)
      expect((connected as unknown as FakeStripe).options).toEqual({ stripeAccount: 'acct_123' })
      // The shared default instance is left alone
      expect(composable.stripe).toBe(platform)
    })

    it('loads an explicit publishable key without replacing the shared instance', async () => {
      const composable = await mountHarness()
      await flush()
      const shared = composable.stripe

      const other = await composable.loadStripe('pk_test_other')

      expect((other as unknown as FakeStripe).key).toBe('pk_test_other')
      expect(composable.stripe).toBe(shared)
    })
  })

  describe('manual load (manualClientLoad: true)', () => {
    beforeEach(() => {
      stripeConfig().manualClientLoad = true
    })

    it('does not load on mount', async () => {
      const composable = await mountHarness()
      await flush()

      expect(stripeJs.loadStripe).not.toHaveBeenCalled()
      expect(composable.stripe).toBeNull()
    })

    it('fills the shared stripe ref when loadStripe() is called with the configured key (as documented)', async () => {
      const composable = await mountHarness()

      const returned = await composable.loadStripe()

      expect(returned).toBeInstanceOf(FakeStripe)
      expect(composable.stripe).toBe(returned)
    })

    it('resolves concurrent loadStripe() calls with the same instance and loads Stripe.js once', async () => {
      stripeJs.manual = true
      const composable = await mountHarness()

      const first = composable.loadStripe()
      const second = composable.loadStripe()
      await flush()
      stripeJs.pending.forEach(p => p.resolve(undefined))
      const [a, b] = await Promise.all([first, second])

      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
      expect(a).toBeInstanceOf(FakeStripe)
      expect(b).toBe(a)
    })
  })

  describe('concurrency and errors', () => {
    it('gives each concurrent call the instance for the key it asked for', async () => {
      stripeConfig().manualClientLoad = true
      stripeJs.manual = true
      const composable = await mountHarness()

      const def = composable.loadStripe()
      const other = composable.loadStripe('pk_test_other')
      await vi.waitFor(() => expect(stripeJs.pending).toHaveLength(2))
      stripeJs.pending.forEach(p => p.resolve(undefined))
      const [a, b] = await Promise.all([def, other])

      expect((a as unknown as FakeStripe).key).toBe('pk_test123')
      expect((b as unknown as FakeStripe).key).toBe('pk_test_other')
    })

    // A shop that switches the connected account in one reactive object
    it('loads the options as they were when loadStripe() was called', async () => {
      stripeConfig().manualClientLoad = true
      const composable = await mountHarness()
      const options = reactive({ stripeAccount: 'acct_A' })

      const first = composable.loadStripe(undefined, options)
      options.stripeAccount = 'acct_B'
      const second = composable.loadStripe(undefined, options)
      const accounts = (await Promise.all([first, second, composable.loadStripe(undefined, { stripeAccount: 'acct_A' })]))
        .map(instance => (instance as unknown as FakeStripe).options?.stripeAccount)

      expect(accounts).toEqual(['acct_A', 'acct_B', 'acct_A'])
    })

    it('never shares an instance of an account that was set after the call', async () => {
      stripeConfig().manualClientLoad = true
      const composable = await mountHarness()
      const options = reactive<{ stripeAccount?: string }>({ stripeAccount: undefined })

      const load = composable.loadStripe(undefined, options)
      options.stripeAccount = 'acct_A'
      await load

      expect((composable.stripe as unknown as FakeStripe).options).not.toHaveProperty('stripeAccount')
    })

    it('isLoading describes the shared instance only, not loads of separate instances', async () => {
      stripeConfig().manualClientLoad = true
      stripeJs.manual = true
      const composable = await mountHarness()

      const other = composable.loadStripe('pk_test_other')
      await vi.waitFor(() => expect(stripeJs.pending).toHaveLength(1))
      expect(composable.isLoading).toBe(false)

      const shared = composable.loadStripe()
      await vi.waitFor(() => expect(stripeJs.pending).toHaveLength(2))
      expect(composable.isLoading).toBe(true)

      stripeJs.pending[1]!.resolve(undefined)
      await shared
      await flush()
      // The separate load is still pending
      expect(composable.isLoading).toBe(false)

      stripeJs.pending[0]!.resolve(undefined)
      await other
    })

    it('fills the shared ref when the shared load was started with explicit options equal to the configured ones', async () => {
      stripeJs.manual = true
      const composable = await mountHarness()

      // Same key and options as configured ({}), so this is the shared load the auto-load joins
      const explicit = composable.loadStripe(undefined, { stripeAccount: undefined })
      await flush()
      stripeJs.pending.forEach(p => p.resolve(undefined))
      const instance = await explicit
      await flush()

      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
      expect(composable.stripe).toBe(instance)
      expect(await composable.loadStripe(undefined, {})).toBe(instance)
      expect(await composable.loadStripe('pk_test123')).toBe(instance)
      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
    })

    it('returns null and resets isLoading when Stripe.js fails to load, and can retry', async () => {
      stripeConfig().manualClientLoad = true
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      stripeJs.loadStripe.mockImplementationOnce(() => Promise.reject(new Error('network down')))
      const composable = await mountHarness()

      expect(await composable.loadStripe()).toBeNull()
      expect(composable.isLoading).toBe(false)
      expect(error).toHaveBeenCalledWith(expect.stringContaining('Failed to load Stripe client'), expect.any(Error))

      expect(await composable.loadStripe()).toBeInstanceOf(FakeStripe)
    })

    it('warns and returns null when no publishable key is configured', async () => {
      stripeConfig().manualClientLoad = true
      const config = stripeConfig()
      const key = config.publishableKey
      config.publishableKey = ''
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const composable = await mountHarness()

        expect(await composable.loadStripe()).toBeNull()
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'))
        expect(stripeJs.loadStripe).not.toHaveBeenCalled()
      }
      finally {
        config.publishableKey = key
      }
    })

    it('returns an instance that was set by hand when no publishable key is configured', async () => {
      stripeConfig().manualClientLoad = true
      const config = stripeConfig()
      const key = config.publishableKey
      config.publishableKey = ''
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { stripe, loadStripe } = useClientStripe()
        // The README flow for a key that comes from an API
        const instance = await loadStripe('pk_from_api')
        stripe.value = instance

        expect(instance).toBeInstanceOf(FakeStripe)
        expect(await loadStripe()).toBe(instance)
        expect(warn).not.toHaveBeenCalled()
      }
      finally {
        config.publishableKey = key
      }
    })
  })

  describe('state', () => {
    it('keeps the Stripe.js instance out of the serialized Nuxt state (payload, persistState reloads)', async () => {
      const composable = await mountHarness()
      await flush()
      expect(composable.stripe).toBeInstanceOf(FakeStripe)

      const state = useNuxtApp().payload.state
      expect(Object.keys(state).filter(key => key.includes('stripe'))).toEqual([])
      // What reloadNuxtApp({ persistState: true }) does; threw on the circular Stripe.js object before
      expect(() => JSON.stringify({ state })).not.toThrow()
    })

    it('shares stripe and isLoading with callers outside a component (plugins, middleware)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const outside = useClientStripe()
      const composable = await mountHarness()
      await flush()

      expect(outside.stripe.value).toBe(composable.stripe)
      expect(outside.isLoading.value).toBe(false)
      // No "onMounted is called when there is no active component instance" from Vue
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not auto-load when called after an await in setup, but loadStripe() still works', async () => {
      const nuxtApp = useNuxtApp()
      const Late = defineComponent({
        async setup() {
          await Promise.resolve()
          return nuxtApp.runWithContext(() => useClientStripe())
        },
        render: () => h('div'),
      })
      const composable = (await mountSuspended(Late)).vm as unknown as ReturnType<typeof useClientStripe>
      await flush()

      expect(stripeJs.loadStripe).not.toHaveBeenCalled()
      expect(await composable.loadStripe()).toBeInstanceOf(FakeStripe)
    })

    it('still stores the instance when the component unmounts while Stripe.js loads', async () => {
      stripeJs.manual = true
      const wrapper = await mountSuspended(Harness)
      await vi.waitFor(() => expect(stripeJs.pending).toHaveLength(1))
      wrapper.unmount()
      stripeJs.pending.forEach(p => p.resolve(undefined))
      await flush()

      const { stripe, isLoading } = useClientStripe()
      expect(stripe.value).toBeInstanceOf(FakeStripe)
      expect(isLoading.value).toBe(false)
    })

    it('tries again when Stripe.js resolved null (as it does during SSR)', async () => {
      stripeJs.loadStripe.mockImplementationOnce(() => Promise.resolve(null))
      const composable = await mountHarness()
      await flush()
      expect(composable.stripe).toBeNull()
      expect(composable.isLoading).toBe(false)

      expect(await composable.loadStripe()).toBeInstanceOf(FakeStripe)
      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(2)
    })
  })

  // The page that causes the mismatches is in test/e2e/hybrid.spec.ts
  describe('while a page of the server hydrates', () => {
    beforeEach(() => {
      stripeConfig().manualClientLoad = true
      Object.assign(useNuxtApp(), { isHydrating: true })
      useNuxtApp().payload.serverRendered = true
    })

    afterEach(() => {
      Object.assign(useNuxtApp(), { isHydrating: false })
      useNuxtApp().payload.serverRendered = false
    })

    // Like nuxtApp.deferHydration()
    async function finishHydration() {
      Object.assign(useNuxtApp(), { isHydrating: false })
      await useNuxtApp().callHook('app:suspense:resolve')
    }

    it('returns the instance, but changes the refs only afterwards', async () => {
      const { stripe, isLoading, loadStripe } = useClientStripe()

      const load = loadStripe()
      expect(isLoading.value).toBe(false)
      const instance = await load
      expect(instance).toBeInstanceOf(FakeStripe)
      expect(stripe.value).toBeNull()
      expect(await loadStripe()).toBe(instance)

      await finishHydration()
      expect(stripe.value).toBe(instance)
      expect(isLoading.value).toBe(false)
      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
    })

    it('shows the loading state when Stripe.js needs longer than the hydration', async () => {
      stripeJs.manual = true
      const { stripe, isLoading, loadStripe } = useClientStripe()

      const load = loadStripe()
      await finishHydration()
      expect(isLoading.value).toBe(true)

      await vi.waitFor(() => expect(stripeJs.pending).toHaveLength(1))
      stripeJs.pending[0]!.resolve(undefined)
      const instance = await load
      expect(stripe.value).toBe(instance)
      expect(isLoading.value).toBe(false)
    })

    // Nuxt ends the hydration after the `page:finish` hooks, which run later than onMounted
    it('changes the refs as soon as a component is mounted', async () => {
      const early = await useClientStripe().loadStripe()
      expect(useClientStripe().stripe.value).toBeNull()

      const seen: unknown[] = []
      await mountSuspended(defineComponent({
        setup() {
          const { stripe, loadStripe } = useClientStripe()
          seen.push(stripe.value)
          onMounted(async () => {
            const instance = await loadStripe()
            seen.push(instance, stripe.value)
          })
          return () => h('div')
        },
      }))
      await flush()

      expect(useNuxtApp().isHydrating).toBe(true)
      expect(seen).toEqual([null, early, early])
      expect(useClientStripe().isLoading.value).toBe(false)
    })

    it('does not wait on a page that was not rendered on the server', async () => {
      useNuxtApp().payload.serverRendered = false
      const { stripe, loadStripe } = useClientStripe()

      const instance = await loadStripe()
      expect(stripe.value).toBe(instance)
      expect(stripe.value).toBeInstanceOf(FakeStripe)
    })
  })

  describe('arguments', () => {
    beforeEach(() => {
      stripeConfig().manualClientLoad = true
    })

    it('ignores a non-string key, so @click="loadStripe" loads the configured instance', async () => {
      const composable = await mountHarness()

      const returned = await (composable.loadStripe as (event: unknown) => Promise<unknown>)(new Event('click'))

      expect(stripeJs.loadStripe).toHaveBeenCalledWith('pk_test123', expect.anything())
      expect(returned).toBeInstanceOf(FakeStripe)
      expect(composable.stripe).toBe(returned)
    })

    it('treats null options like no options', async () => {
      const composable = await mountHarness()

      const returned = await composable.loadStripe(undefined, null as never)

      expect(composable.stripe).toBe(returned)
    })

    it('returns the same instance for repeated calls with the same key and options', async () => {
      const composable = await mountHarness()

      const first = await composable.loadStripe(undefined, { stripeAccount: 'acct_1' })
      const second = await composable.loadStripe(undefined, { stripeAccount: 'acct_1' })
      const other = await composable.loadStripe(undefined, { stripeAccount: 'acct_2' })

      expect(second).toBe(first)
      expect(other).not.toBe(first)
      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(2)
    })

    it('does not depend on the order of the option keys', async () => {
      const composable = await mountHarness()

      const [a, b] = await Promise.all([
        composable.loadStripe(undefined, { locale: 'de', stripeAccount: 'acct_1' }),
        composable.loadStripe(undefined, { stripeAccount: 'acct_1', locale: 'de' }),
      ])

      expect(b).toBe(a)
      expect(stripeJs.loadStripe).toHaveBeenCalledTimes(1)
    })

    it('does not cache a failed load of a separate instance', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      stripeJs.loadStripe.mockImplementationOnce(() => Promise.reject(new Error('network down')))
      const composable = await mountHarness()

      expect(await composable.loadStripe('pk_test_other')).toBeNull()
      expect(await composable.loadStripe('pk_test_other')).toBeInstanceOf(FakeStripe)
    })

    it.each(['sk_live_abc', 'sk_test_abc', 'rk_live_abc'])('refuses to load Stripe.js with a secret key (%s)', async (secret) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const composable = await mountHarness()

      expect(await composable.loadStripe(secret)).toBeNull()
      expect(stripeJs.loadStripe).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledWith(expect.stringContaining('secret key'))
      expect(composable.isLoading).toBe(false)
    })

    it('warns for an empty string key instead of falling back to the configured one', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const composable = await mountHarness()

      expect(await composable.loadStripe('')).toBeNull()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'))
      expect(stripeJs.loadStripe).not.toHaveBeenCalled()
    })
  })
})
