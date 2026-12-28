import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, isProxy, nextTick, onMounted, reactive, ref } from 'vue'
import type { Ref } from 'vue'
import type { Stripe } from '@stripe/stripe-js'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { useNuxtApp } from 'nuxt/app'
import { useClientStripe } from '../../src/runtime/composables/useClientStripe'
import type { UseClientStripeOptions, UseClientStripeReturn } from '../../src/runtime/types'
import { changeConfig, createFakeLoader, FakeStripe, flush } from './fakeStripe'

const stripeJs = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createFakeLoader> }))
vi.mock('@stripe/stripe-js/pure', () => ({ get loadStripe() { return stripeJs.current.loadStripe } }))

const loader = stripeJs.current = createFakeLoader()

async function mountCaller(options?: UseClientStripeOptions) {
  let client!: UseClientStripeReturn
  const wrapper = await mountSuspended(defineComponent({
    setup() {
      client = useClientStripe(options)
      return () => h('div')
    },
  }))
  return Object.assign(client, { unmount: () => wrapper.unmount() })
}

const accountOf = (stripe: Ref<Stripe | null>) => (stripe.value as unknown as FakeStripe | null)?.options.stripeAccount
const byHand = (key = 'pk_by_hand') => new FakeStripe(key, {}) as unknown as Stripe

describe('useClientStripe', () => {
  let restoreConfig: () => void
  let logged: ReturnType<typeof vi.spyOn>
  let warned: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    loader.reset()
    restoreConfig = changeConfig({})
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    restoreConfig()
    vi.restoreAllMocks()
  })

  describe('load', () => {
    it('loads the configured key on mount and goes from idle over loading to ready', async () => {
      loader.isManual = true
      const seen: string[] = []
      await mountSuspended(defineComponent({
        setup() {
          const { status, isLoading } = useClientStripe()
          return () => {
            seen.push(`${status.value} ${isLoading.value}`)
            return h('div')
          }
        },
      }))
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))
      loader.pending[0]!.resolve()
      await flush()

      expect(seen).toEqual(['idle false', 'loading true', 'ready false'])
      expect(loader.loadStripe).toHaveBeenCalledExactlyOnceWith('pk_test123', {})
    })

    it('loads once for several components with the same key and options', async () => {
      loader.isManual = true
      const a = await mountCaller()
      const b = await mountCaller({ locale: undefined })
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))
      loader.pending[0]!.resolve()
      await flush()

      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
      expect(a.stripe.value).toBeInstanceOf(FakeStripe)
      expect(b.stripe.value).toBe(a.stripe.value)
    })

    it.each([
      { module: 'manual', own: undefined, loads: 0 },
      { module: 'mounted', own: 'manual', loads: 0 },
      { module: 'manual', own: 'mounted', loads: 1 },
      { module: 'global', own: undefined, loads: 1 },
    ] as const)('module load $module and load $own of the composable: $loads load(s) on mount', async ({ module, own, loads }) => {
      changeConfig({ load: module })
      const { status, loadStripe } = await mountCaller({ load: own })
      await flush()
      expect(loader.loadStripe).toHaveBeenCalledTimes(loads)

      await loadStripe()
      expect(status.value).toBe('ready')
      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
    })

    it('does not load outside of a component, everything else works', async () => {
      const { stripe, status, loadStripe } = useClientStripe()
      await flush()
      expect(status.value).toBe('idle')

      const instance = await loadStripe()
      expect(instance).toBeInstanceOf(FakeStripe)
      expect(stripe.value).toBe(instance)
      // No "onMounted is called when there is no active component instance" from Vue
      expect(warned).not.toHaveBeenCalled()
    })

    it('keeps the instance when the component unmounts while Stripe.js loads', async () => {
      loader.isManual = true
      const { unmount } = await mountCaller()
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))
      unmount()
      loader.pending[0]!.resolve()
      await flush()

      expect(useClientStripe().status.value).toBe('ready')
    })
  })

  describe('stripeAccount', () => {
    it.each([undefined, null, ''])('loads nothing while the account is %j, never the platform', async (value) => {
      const platform = await mountCaller()
      await flush()
      expect(platform.status.value).toBe('ready')

      const { stripe, status, error, loadStripe, retry } = await mountCaller({ stripeAccount: value })
      await flush()

      expect(await loadStripe()).toBeNull()
      expect(await retry()).toBeNull()
      expect(status.value).toBe('idle')
      expect(stripe.value).toBeNull()
      expect(error.value).toBeNull()
      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
    })

    it.each(['acct_', 'foo', 'acct_1/x'])('reports C004 for %j', async (value) => {
      const { stripe, status, error, loadStripe } = await mountCaller({ stripeAccount: value })
      await flush()

      expect(status.value).toBe('error')
      expect(error.value?.code).toBe('NUXT_STRIPE_C004')
      expect(await loadStripe()).toBeNull()
      expect(stripe.value).toBeNull()
      expect(loader.loadStripe).not.toHaveBeenCalled()
      expect(logged).toHaveBeenCalledTimes(1)
    })

    it('loads the account when it arrives after the mount', async () => {
      const account = ref<string>()
      const { stripe, status } = await mountCaller({ stripeAccount: account })
      await flush()
      expect(status.value).toBe('idle')

      account.value = 'acct_1'
      await flush()
      expect(status.value).toBe('ready')
      expect(accountOf(stripe)).toBe('acct_1')
    })

    it('never shows the instance of the old account, also when the old load ends last', async () => {
      loader.isManual = true
      const account = ref('acct_1')
      const { stripe, status } = await mountCaller({ stripeAccount: () => account.value })
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))

      account.value = 'acct_2'
      await vi.waitFor(() => expect(loader.pending).toHaveLength(2))
      loader.pending[1]!.resolve()
      await flush()
      expect(accountOf(stripe)).toBe('acct_2')
      loader.pending[0]!.resolve()
      await flush()
      expect(accountOf(stripe)).toBe('acct_2')

      // In the same tick, before any watcher runs
      account.value = 'acct_3'
      expect(stripe.value).toBeNull()
      expect(status.value).toBe('idle')
      account.value = 'acct_1'
      expect(accountOf(stripe)).toBe('acct_1')
      expect(loader.loadStripe).toHaveBeenCalledTimes(2)
    })

    it('follows the account with load: manual only after this caller has loaded once', async () => {
      const account = ref('acct_1')
      const { stripe, loadStripe } = await mountCaller({ stripeAccount: account, load: 'manual' })
      account.value = 'acct_2'
      await flush()
      expect(loader.loadStripe).not.toHaveBeenCalled()

      await loadStripe()
      account.value = 'acct_3'
      await flush()
      expect(accountOf(stripe)).toBe('acct_3')
    })

    it('stops following the account after the unmount', async () => {
      const account = ref('acct_1')
      const { unmount } = await mountCaller({ stripeAccount: account })
      await flush()
      unmount()
      account.value = 'acct_2'
      await flush()

      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
    })

    it('resolves null with C004 for loadStripe(undefined, { stripeAccount: undefined })', async () => {
      const { stripe, status, loadStripe } = await mountCaller()
      await flush()
      const platform = stripe.value

      expect(await loadStripe(undefined, { stripeAccount: undefined })).toBeNull()
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('NUXT_STRIPE_C004'))
      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
      // The platform entry of this caller is another one
      expect(status.value).toBe('ready')
      expect(stripe.value).toBe(platform)
    })
  })

  describe('options', () => {
    it('merges module options, own options and those of loadStripe', async () => {
      changeConfig({ load: 'manual', options: { locale: 'de', apiVersion: '2026-01-01' } })

      const a = await mountCaller()
      await a.loadStripe()
      const b = await mountCaller({ locale: 'fr', stripeAccount: 'acct_1' })
      await b.loadStripe()
      await b.loadStripe(undefined, { locale: 'it' })
      await b.loadStripe(undefined, { locale: undefined, stripeAccount: 'acct_2' })

      expect(loader.instances.map(({ options }) => options)).toEqual([
        { locale: 'de', apiVersion: '2026-01-01' },
        { locale: 'fr', apiVersion: '2026-01-01', stripeAccount: 'acct_1' },
        { locale: 'it', apiVersion: '2026-01-01', stripeAccount: 'acct_1' },
        { locale: 'fr', apiVersion: '2026-01-01', stripeAccount: 'acct_2' },
      ])
    })

    it('returns another key or other options as their own instance and leaves the refs alone', async () => {
      const { stripe, status, loadStripe } = await mountCaller()
      await flush()
      const shared = stripe.value

      loader.isManual = true
      const other = loadStripe('pk_test_other')
      const account = loadStripe(undefined, { stripeAccount: 'acct_1' })
      await vi.waitFor(() => expect(loader.pending).toHaveLength(2))
      expect(status.value).toBe('ready')
      loader.pending.forEach(({ resolve }) => resolve())

      expect(await other).toMatchObject({ key: 'pk_test_other' })
      expect(await account).toMatchObject({ options: { stripeAccount: 'acct_1' } })
      expect(stripe.value).toBe(shared)
    })

    it('returns the same instance for the same key and options in another order', async () => {
      const { loadStripe } = await mountCaller({ load: 'manual' })
      const [a, b] = await Promise.all([
        loadStripe(undefined, { locale: 'de', stripeAccount: 'acct_1' }),
        loadStripe('pk_test123', { stripeAccount: 'acct_1', locale: 'de' }),
      ])

      expect(a).toBeInstanceOf(FakeStripe)
      expect(b).toBe(a)
      expect(loader.loadStripe).toHaveBeenCalledTimes(1)
    })

    // A shop that switches the connected account in one reactive object
    it('loads the options as they were when loadStripe() was called', async () => {
      const { loadStripe } = await mountCaller({ load: 'manual' })
      const options = reactive({ stripeAccount: 'acct_1', betas: ['a'] })
      const first = loadStripe(undefined, options)
      options.stripeAccount = 'acct_2'
      options.betas.push('b')
      const second = loadStripe(undefined, options)
      await Promise.all([first, second])

      expect(loader.instances.map(instance => instance.options)).toEqual([
        { stripeAccount: 'acct_1', betas: ['a'] },
        { stripeAccount: 'acct_2', betas: ['a', 'b'] },
      ])
    })

    it('ignores the click event of @click="loadStripe"', async () => {
      const { stripe, loadStripe } = await mountCaller({ load: 'manual' })
      const returned = await (loadStripe as (event: unknown) => Promise<unknown>)(new Event('click'))

      expect(loader.loadStripe).toHaveBeenCalledExactlyOnceWith('pk_test123', {})
      expect(stripe.value).toBe(returned)
    })
  })

  describe('errors', () => {
    it('reports C002 once for all callers, never rejects and loads again with retry()', async () => {
      loader.isManual = true
      const a = await mountCaller()
      const b = await mountCaller()
      const loading = a.loadStripe()
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))
      loader.pending[0]!.reject(new Error('Failed to load Stripe.js'))

      expect(await loading).toBeNull()
      expect(a.status.value).toBe('error')
      expect(b.error.value).toMatchObject({ code: 'NUXT_STRIPE_C002', cause: { message: 'Failed to load Stripe.js' } })
      expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/NUXT_STRIPE_C002.*\n.*Failed to load Stripe\.js/))

      loader.isManual = false
      const retried = b.retry()
      expect(a.status.value).toBe('loading')
      expect(a.error.value).toBeNull()
      expect(await retried).toBeInstanceOf(FakeStripe)
      expect(a.status.value).toBe('ready')
      // Nothing left to repeat
      expect(await a.retry()).toBe(a.stripe.value)
      expect(loader.loadStripe).toHaveBeenCalledTimes(2)
    })

    // Texts of Vite (dev and build) and webpack
    it.each([
      'Could not resolve "@stripe/stripe-js/pure" imported by "@shooteger/nuxt-stripe". Is it installed?',
      'Cannot find module \'@stripe/stripe-js/pure\'',
    ])('reports C005 when the package is missing: %s', async (message) => {
      loader.loadStripe.mockImplementationOnce(() => Promise.reject(new Error(message)))
      const { error } = await mountCaller()
      await flush()

      expect(error.value?.code).toBe('NUXT_STRIPE_C005')
    })

    it.each([
      ['', 'NUXT_STRIPE_C001'],
      ['sk_live_abc', 'NUXT_STRIPE_C003'],
      [' rk_live_abc', 'NUXT_STRIPE_C003'],
      [' pk_live_abc', 'NUXT_STRIPE_C010'],
      ['"pk_live_abc"', 'NUXT_STRIPE_C010'],
      ['token-live_abc', 'NUXT_STRIPE_C010'],
    ])('does not load with the configured key %j (%s)', async (publishableKey, code) => {
      changeConfig({ publishableKey })
      const { status, error, loadStripe } = await mountCaller()
      await flush()

      expect(await loadStripe()).toBeNull()
      expect(status.value).toBe('error')
      expect(error.value?.code).toBe(code)
      expect(loader.loadStripe).not.toHaveBeenCalled()
      expect(logged.mock.calls.join()).not.toContain('live_abc')
    })

    it.each(['pk_', 'not-a-key', 'sk_live_abc'])('does not load with the key %j from elsewhere', async (key) => {
      const { loadStripe } = await mountCaller({ load: 'manual' })

      expect(await loadStripe(key)).toBeNull()
      expect(loader.loadStripe).not.toHaveBeenCalled()
    })

    it('does not fall back to the configured key for an empty one', async () => {
      const { loadStripe } = await mountCaller({ load: 'manual' })
      expect(await loadStripe('')).toBeNull()
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('NUXT_STRIPE_C001'))
    })
  })

  describe('stripe set by hand', () => {
    it('fills the entry of all callers with the same key and options, null empties it', async () => {
      const a = await mountCaller({ load: 'manual' })
      const b = await mountCaller({ load: 'manual' })
      const other = await mountCaller({ load: 'manual', stripeAccount: 'acct_1' })
      loader.loadStripe.mockImplementationOnce(() => Promise.reject(new Error('blocked')))
      await a.loadStripe()
      expect(b.status.value).toBe('error')

      const instance = byHand()
      a.stripe.value = instance
      expect(b.stripe.value).toBe(instance)
      expect(b.status.value).toBe('ready')
      expect(b.error.value).toBeNull()
      expect(await b.loadStripe()).toBe(instance)
      expect(other.stripe.value).toBeNull()

      a.stripe.value = null
      expect(b.status.value).toBe('idle')
    })

    it('works without a configured key, for a key that comes from an API', async () => {
      changeConfig({ publishableKey: '' })
      const { stripe, status, loadStripe } = await mountCaller({ load: 'manual' })
      stripe.value = await loadStripe('pk_from_api')

      expect(status.value).toBe('ready')
      expect(await loadStripe()).toBe(stripe.value)
      expect(logged).not.toHaveBeenCalled()
    })

    it('stays when a load ends or fails afterwards', async () => {
      loader.isManual = true
      const { stripe, status, loadStripe } = await mountCaller({ load: 'manual' })
      const loading = loadStripe()
      await vi.waitFor(() => expect(loader.pending).toHaveLength(1))
      const instance = byHand()
      stripe.value = instance
      loader.pending[0]!.reject(new Error('blocked'))

      expect(await loading).toBe(instance)
      expect(status.value).toBe('ready')
    })

    it('is ignored with a warning while the account is empty', async () => {
      const { stripe, status } = await mountCaller({ stripeAccount: null })
      stripe.value = byHand()

      expect(stripe.value).toBeNull()
      expect(status.value).toBe('idle')
      expect(warned).toHaveBeenCalledWith(expect.stringContaining('NUXT_STRIPE_C004'))
    })
  })

  it('stays out of the serialized Nuxt state and is not wrapped in a proxy', async () => {
    const { stripe, loadStripe } = await mountCaller()
    await flush()

    expect(isProxy(stripe.value)).toBe(false)
    expect(isProxy(ref(stripe.value).value)).toBe(false)
    expect(await loadStripe()).toBe(stripe.value)
    const { state } = useNuxtApp().payload
    expect(Object.keys(state).filter(key => key.includes('stripe'))).toEqual([])
  })

  // The pages that cause the mismatches are in test/e2e
  describe('hydration', () => {
    it('hydrates server HTML without a mismatch when Stripe.js is already loaded', async () => {
      await useClientStripe().loadStripe()

      const nuxtApp = useNuxtApp()
      const root = document.createElement('div')
      root.innerHTML = '<p>idle</p>'
      const app = createSSRApp({
        setup() {
          const { status } = nuxtApp.runWithContext(() => useClientStripe()) as UseClientStripeReturn
          return () => h('p', status.value)
        },
      })
      app.mount(root)
      await nextTick()

      expect(warned).not.toHaveBeenCalled()
      expect(logged).not.toHaveBeenCalled()
      expect(root.innerHTML).toBe('<p>ready</p>')
      app.unmount()
    })

    it('has the instance after loadStripe() in onMounted, before Nuxt ends the hydration', async () => {
      const seen: boolean[] = []
      const root = document.createElement('div')
      root.innerHTML = '<p></p>'
      const nuxtApp = useNuxtApp()
      const app = createSSRApp({
        setup() {
          const { stripe, loadStripe } = nuxtApp.runWithContext(() => useClientStripe()) as UseClientStripeReturn
          onMounted(async () => {
            const instance = await loadStripe()
            seen.push(stripe.value === instance && instance !== null)
          })
          return () => h('p')
        },
      })
      app.mount(root)
      await flush()

      expect(seen).toEqual([true])
      app.unmount()
    })

    // A plugin or a store: its refs can be part of any component of the page
    it.each([
      { serverRendered: true, before: 'idle' },
      { serverRendered: false, before: 'ready' },
    ])('is $before outside of a component until the page is hydrated (serverRendered: $serverRendered)', async ({ serverRendered, before }) => {
      const nuxtApp = useNuxtApp()
      Object.assign(nuxtApp, { isHydrating: true })
      nuxtApp.payload.serverRendered = serverRendered
      try {
        const { status, stripe, loadStripe } = useClientStripe()
        const instance = await loadStripe()
        expect(instance).toBeInstanceOf(FakeStripe)
        expect(status.value).toBe(before)

        await nuxtApp.callHook('app:suspense:resolve')
        expect(status.value).toBe('ready')
        expect(stripe.value).toBe(instance)
      }
      finally {
        Object.assign(nuxtApp, { isHydrating: false })
        nuxtApp.payload.serverRendered = false
      }
    })
  })
})
