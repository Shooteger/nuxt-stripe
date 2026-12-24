import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, isReactive, KeepAlive, nextTick, reactive, ref, watch } from 'vue'
import type { VNode } from 'vue'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { useStripeElements } from '../../src/runtime/composables/useStripeElements'
import type { StripeConfirmOptions, UseStripeElementsOptions, UseStripeElementsReturn } from '../../src/runtime/types'
import { changeConfig, createFakeLoader, flush } from './fakeStripe'

const stripeJs = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createFakeLoader> }))
vi.mock('@stripe/stripe-js/pure', () => ({ get loadStripe() { return stripeJs.current.loadStripe } }))

const loader = stripeJs.current = createFakeLoader()

const SECRET = 'pi_1_secret_a'
const returnUrl = '/done'

type Options = Partial<UseStripeElementsOptions>

async function mountForm(options: Options = {}, wrap: (form: () => VNode) => () => unknown = form => form) {
  let api!: UseStripeElementsReturn
  const hasContainer = ref(true)
  const Form = defineComponent({
    setup() {
      const { container } = api = useStripeElements({ clientSecret: SECRET, ...options })
      return () => h('form', hasContainer.value ? [h('div', { ref: container })] : [])
    },
  })
  const wrapper = await mountSuspended(defineComponent({ setup: () => wrap(() => h(Form)) as () => VNode }))
  await flush()
  return Object.assign(api, { hasContainer, unmount: () => wrapper.unmount() })
}

const stripe = () => loader.instances.at(-1)!
const element = () => stripe().element

async function mountReady(options?: Options) {
  const form = await mountForm(options)
  element().emit('ready')
  expect(form.status.value).toBe('ready')
  return form
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => resolve = r)
  return { promise, resolve }
}

describe('useStripeElements', () => {
  let restoreConfig: () => void
  let logged: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    loader.reset()
    restoreConfig = changeConfig({})
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    restoreConfig()
    vi.restoreAllMocks()
  })

  describe('mount', () => {
    it('mounts the Payment Element with all options and is ready after its event', async () => {
      const { status, container, elements } = await mountForm({
        appearance: { theme: 'night' },
        locale: 'de',
        elementOptions: { layout: 'tabs' },
        elementsOptions: { loader: 'always' },
      })

      expect(status.value).toBe('loading')
      expect(stripe().options).toEqual({ locale: 'de' })
      expect(stripe().elementsOptions).toHaveBeenCalledExactlyOnceWith({ clientSecret: SECRET, appearance: { theme: 'night' }, loader: 'always' })
      expect(element()).toMatchObject({ type: 'payment', options: { layout: 'tabs' } })
      expect(element().container).toBe(container.value)

      element().emit('ready')
      expect(status.value).toBe('ready')
      expect(elements.value).not.toBeNull()
    })

    it('waits for the secret, the container and Stripe.js', async () => {
      loader.isManual = true
      const clientSecret = ref<string | null>(null)
      const { status, hasContainer } = await mountForm({ clientSecret })
      hasContainer.value = false
      await flush()
      clientSecret.value = SECRET
      await flush()
      expect(status.value).toBe('idle')

      hasContainer.value = true
      await flush()
      expect(status.value).toBe('loading')
      expect(stripe().created).toHaveLength(0)

      loader.pending[0]!.resolve()
      await flush()
      expect(stripe().log).toEqual(['mount'])
    })

    it('loads Stripe.js with load: manual, but only when an element is wanted', async () => {
      changeConfig({ load: 'manual' })
      const clientSecret = ref<string>()
      const { status } = await mountForm({ clientSecret })
      expect(loader.loadStripe).not.toHaveBeenCalled()

      clientSecret.value = SECRET
      await flush()
      expect(status.value).toBe('loading')
      expect(stripe().log).toEqual(['mount'])
    })

    it('loads nothing while the account is empty', async () => {
      const stripeAccount = ref<string>()
      const { status, error } = await mountForm({ stripeAccount })
      expect(loader.loadStripe).not.toHaveBeenCalled()
      expect(status.value).toBe('idle')
      expect(error.value).toBeNull()

      stripeAccount.value = 'acct_1'
      await flush()
      expect(stripe().options.stripeAccount).toBe('acct_1')
      expect(stripe().log).toEqual(['mount'])
    })

    it('exposes the new element before it is mounted', async () => {
      const mounted: boolean[] = []
      await mountSuspended(defineComponent({
        setup() {
          const { container, element, elements } = useStripeElements({ clientSecret: SECRET })
          watch(element, () => mounted.push(!elements.value || stripe().log.includes('mount')), { flush: 'sync' })
          return () => h('div', { ref: container })
        },
      }))
      await flush()

      expect(mounted).toEqual([false])
    })
  })

  describe('changes', () => {
    it('destroys and mounts again when the container disappears and comes back', async () => {
      const { status, hasContainer, element: exposed, elements } = await mountReady()
      hasContainer.value = false
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy'])
      expect([status.value, exposed.value, elements.value]).toEqual(['idle', null, null])

      hasContainer.value = true
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
      expect(status.value).toBe('loading')
    })

    it('destroys and mounts again in <KeepAlive>', async () => {
      const isOpen = ref(true)
      const { status, unmount } = await mountForm({}, form => () => h(KeepAlive, () => isOpen.value ? form() : h('p')))
      element().emit('ready')
      isOpen.value = false
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy'])
      expect(status.value).toBe('idle')

      isOpen.value = true
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
      expect(status.value).toBe('loading')

      unmount()
      expect(element().isDestroyed).toBe(true)
    })

    it('replaces the element when the secret changes and ignores the events of the old one', async () => {
      const clientSecret = ref(SECRET)
      const { status, error, element: exposed } = await mountReady({ clientSecret })
      const old = element()
      clientSecret.value = 'pi_2_secret_b'
      // In the same tick
      expect(old.isDestroyed).toBe(true)
      expect(exposed.value).toBeNull()
      expect(status.value).toBe('loading')

      await flush()
      expect(stripe().elementsOptions).toHaveBeenLastCalledWith({ clientSecret: 'pi_2_secret_b' })
      old.emit('ready')
      old.emit('loaderror', { error: { type: 'api_error' } })
      expect(status.value).toBe('loading')
      expect(error.value).toBeNull()
    })

    it('replaces the element when the account changes, also during a slow load', async () => {
      const stripeAccount = ref('acct_1')
      const { status, elements } = await mountReady({ stripeAccount })
      const first = stripe()

      loader.isManual = true
      stripeAccount.value = 'acct_2'
      expect(first.element.isDestroyed).toBe(true)
      expect(elements.value).toBeNull()
      await flush()
      stripeAccount.value = 'acct_3'
      await flush()

      const [second, third] = loader.pending
      third!.resolve()
      await flush()
      second!.resolve()
      await flush()
      expect(second!.instance.created).toHaveLength(0)
      expect(third!.instance.log).toEqual(['mount'])
      third!.instance.element.emit('ready')
      expect(status.value).toBe('ready')
    })

    it('updates the appearance without a new element', async () => {
      const appearance = reactive({ theme: 'stripe' as 'stripe' | 'night' })
      await mountReady({ appearance: () => appearance })
      appearance.theme = 'night'
      await nextTick()

      expect(stripe().update).toHaveBeenCalledExactlyOnceWith({ appearance: { theme: 'night' } })
      expect(isReactive((stripe().update.mock.lastCall![0] as { appearance: object }).appearance)).toBe(false)
      expect(stripe().log).toEqual(['mount'])
    })

    it('destroys the element once when the component is unmounted', async () => {
      const { unmount, status } = await mountReady()
      unmount()
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy'])
      expect(status.value).toBe('idle')
    })
  })

  describe('errors', () => {
    it.each(['cs_test_1_secret_a', 'pi_1', 'whatever'])('reports C006 for the secret %s without logging it', async (clientSecret) => {
      const { status, error } = await mountForm({ clientSecret })
      expect(status.value).toBe('error')
      expect(error.value?.code).toBe('NUXT_STRIPE_C006')
      expect(logged).toHaveBeenCalledTimes(1)
      expect(logged.mock.calls.join()).not.toContain(clientSecret)
      expect(error.value?.message).not.toContain(clientSecret)
    })

    it('reports a loaderror as C008 with its cause, and mounts again with retry()', async () => {
      const { status, error, retry } = await mountForm()
      const cause = { type: 'invalid_request_error', message: 'No such payment_intent', payment_intent: { client_secret: SECRET } }
      element().emit('loaderror', { error: cause })
      expect(status.value).toBe('error')
      expect(error.value).toMatchObject({ code: 'NUXT_STRIPE_C008', cause })
      expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('No such payment_intent'))
      expect(logged.mock.calls.join()).not.toContain(SECRET)

      await retry()
      expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
      element().emit('ready')
      expect(status.value).toBe('ready')
    })

    it('reports C008 when Stripe.js throws for the options', async () => {
      loader.isManual = true
      const { status, error } = await mountForm()
      const cause = new Error('Invalid value for elements()')
      vi.spyOn(loader.pending[0]!.instance, 'elements').mockImplementation(() => {
        throw cause
      })
      loader.pending[0]!.resolve()
      await flush()

      expect(status.value).toBe('error')
      expect(error.value).toMatchObject({ code: 'NUXT_STRIPE_C008', cause })
    })

    it('shows a failed load of Stripe.js and mounts after retry()', async () => {
      loader.loadStripe.mockImplementationOnce(() => Promise.reject(new Error('blocked')))
      const { status, error, retry } = await mountForm()
      expect(status.value).toBe('error')
      expect(error.value?.code).toBe('NUXT_STRIPE_C002')

      await retry()
      await flush()
      expect(loader.loadStripe).toHaveBeenCalledTimes(2)
      expect(status.value).toBe('loading')
      expect(stripe().log).toEqual(['mount'])
    })
  })

  describe('confirm', () => {
    it('submits in the tick of the call, runs beforeConfirm, then confirms', async () => {
      const { confirm } = await mountReady()
      const order: string[] = []
      stripe().submit.mockImplementation(async () => {
        order.push('submit')
        return {}
      })
      stripe().confirmPayment.mockImplementation(async () => {
        order.push('confirm')
        return { paymentIntent: { id: 'pi_1', status: 'processing' } }
      })
      const result = confirm({
        returnUrl,
        beforeConfirm: async () => {
          await nextTick()
          order.push('beforeConfirm')
        },
      })
      expect(order).toEqual(['submit'])

      expect(await result).toEqual({ ok: true, intent: { id: 'pi_1', status: 'processing' } })
      expect(order).toEqual(['submit', 'beforeConfirm', 'confirm'])
    })

    const params = { payment_method_data: { billing_details: { name: 'A' } }, receipt_email: 'a@example.com' }

    it('confirms a PaymentIntent with an absolute return_url and the given params', async () => {
      const { confirm, elements } = await mountReady()
      await confirm({ returnUrl, params, redirect: 'always' })

      expect(stripe().confirmPayment).toHaveBeenCalledExactlyOnceWith({
        elements: elements.value,
        redirect: 'always',
        confirmParams: { ...params, return_url: new URL('/done', window.location.href).href },
      })
    })

    it('confirms a SetupIntent with payment_method_data only', async () => {
      const { confirm, elements } = await mountReady({ clientSecret: 'seti_1_secret_a' })
      const result = await confirm({ returnUrl: 'https://shop.example/done', params })

      expect(result).toMatchObject({ ok: true, intent: { id: 'seti_1' } })
      expect(stripe().confirmPayment).not.toHaveBeenCalled()
      expect(stripe().confirmSetup).toHaveBeenCalledExactlyOnceWith({
        elements: elements.value,
        redirect: 'if_required',
        confirmParams: { payment_method_data: params.payment_method_data, return_url: 'https://shop.example/done' },
      })
    })

    it('refuses with C007 before the element is ready', async () => {
      const { confirm } = await mountForm()
      expect(await confirm({ returnUrl })).toMatchObject({ ok: false, error: { kind: 'bug' }, cause: { code: 'NUXT_STRIPE_C007' } })
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('NUXT_STRIPE_C007'))
      expect(stripe().submit).not.toHaveBeenCalled()
    })

    it.each([
      ['a click event', new Event('click')],
      ['nothing', undefined],
      ['an empty URL', { returnUrl: '' }],
      ['a javascript: URL', { returnUrl: 'javascript:alert(1)' }],
      ['a broken URL', { returnUrl: 'https://' }],
    ])('refuses with C009 for %s', async (_name, options) => {
      const { confirm } = await mountReady()
      expect(await confirm(options as StripeConfirmOptions)).toMatchObject({ ok: false, error: { kind: 'bug' }, cause: { code: 'NUXT_STRIPE_C009' } })
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('NUXT_STRIPE_C009'))
      expect(stripe().submit).not.toHaveBeenCalled()
    })

    it('gives a second call the promise of the first, and works again afterwards', async () => {
      const { confirm } = await mountReady()
      const first = confirm({ returnUrl })
      expect(confirm({ returnUrl })).toBe(first)
      await first
      expect(stripe().confirmPayment).toHaveBeenCalledTimes(1)

      await confirm({ returnUrl })
      expect(stripe().confirmPayment).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['submit() reports an error', () => stripe().submit.mockResolvedValue({ error: { type: 'validation_error', message: 'Incomplete' } }), 'customer'],
      ['submit() throws', () => stripe().submit.mockRejectedValue(new Error('x')), 'bug'],
      ['beforeConfirm throws', () => {}, 'bug'],
    ])('confirms nothing when %s', async (_name, prepare, kind) => {
      const { confirm } = await mountReady()
      prepare()
      const beforeConfirm = vi.fn(() => {
        throw new Error('sold out')
      })
      const result = await confirm({ returnUrl, beforeConfirm })

      expect(result).toMatchObject({ ok: false, error: { kind }, cause: { message: expect.any(String) } })
      expect(stripe().confirmPayment).not.toHaveBeenCalled()
    })

    it.each([
      ['by result', () => stripe().confirmPayment.mockResolvedValue({ error: { type: 'card_error', code: 'card_declined', message: 'Declined' } })],
      ['by throw', () => stripe().confirmPayment.mockRejectedValue({ type: 'card_error', code: 'card_declined', message: 'Declined' })],
    ])('returns a failed confirmation %s', async (_name, prepare) => {
      const { confirm, status } = await mountReady()
      prepare()
      expect(await confirm({ returnUrl })).toEqual({
        ok: false,
        error: { kind: 'customer', code: 'card_declined', message: 'Declined' },
        cause: { type: 'card_error', code: 'card_declined', message: 'Declined' },
      })
      expect(status.value).toBe('ready')
    })

    it.each([
      ['payment_intent', 'succeeded', true],
      ['payment_intent', 'processing', true],
      ['payment_intent', 'requires_capture', true],
      ['setup_intent', 'succeeded', true],
      ['payment_intent', 'requires_payment_method', false],
    ])('an error with a %s that is %s: ok is %s', async (name, status, ok) => {
      const { confirm } = await mountReady()
      const intent = { id: 'pi_1', status }
      stripe().confirmPayment.mockResolvedValue({ error: { type: 'invalid_request_error', [name]: intent } })
      expect(await confirm({ returnUrl })).toMatchObject(ok ? { ok, intent } : { ok })
    })

    it('ends with its own result when the secret changes, the new element comes afterwards', async () => {
      const clientSecret = ref(SECRET)
      const { confirm, status } = await mountReady({ clientSecret })
      const confirmation = deferred<unknown>()
      stripe().confirmPayment.mockReturnValue(confirmation.promise)
      const result = confirm({ returnUrl })
      await flush()

      clientSecret.value = 'seti_2_secret_b'
      await flush()
      expect(stripe().log).toEqual(['mount'])
      confirmation.resolve({ paymentIntent: { id: 'pi_1', status: 'succeeded' } })
      expect(await result).toMatchObject({ ok: true, intent: { id: 'pi_1' } })

      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
      expect(stripe().elementsOptions).toHaveBeenLastCalledWith({ clientSecret: 'seti_2_secret_b' })
      expect(status.value).toBe('loading')
    })

    it('mounts no new form while a payment is running', async () => {
      const { confirm, retry, status, hasContainer } = await mountReady()
      const confirmation = deferred<unknown>()
      stripe().confirmPayment.mockReturnValue(confirmation.promise)
      const result = confirm({ returnUrl })
      await flush()

      element().emit('loaderror', { error: { type: 'api_error' } })
      expect(status.value).toBe('error')
      await retry()
      expect(stripe().log).toEqual(['mount'])

      hasContainer.value = false
      await flush()
      hasContainer.value = true
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy'])

      confirmation.resolve({ paymentIntent: { id: 'pi_1', status: 'succeeded' } })
      expect(await result).toMatchObject({ ok: true })
      await flush()
      expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
    })

    // Otherwise the buyer pays the old one, and then the new one as well
    it.each(['clientSecret', 'stripeAccount'] as const)('does not confirm when `%s` changes during beforeConfirm', async (name) => {
      const options = { clientSecret: ref(SECRET), stripeAccount: ref('acct_1') }
      const { confirm, status } = await mountReady(options)
      const first = stripe()
      const result = await confirm({ returnUrl, beforeConfirm: async () => {
        options[name].value = name === 'clientSecret' ? 'pi_2_secret_b' : 'acct_2'
        await flush()
      } })

      expect(result).toMatchObject({ ok: false, cause: { code: 'NUXT_STRIPE_C007' } })
      await flush()
      element().emit('ready')
      expect(status.value).toBe('ready')
      expect(first.confirmPayment).not.toHaveBeenCalled()

      expect(await confirm({ returnUrl })).toMatchObject({ ok: true })
      expect(stripe().confirmPayment).toHaveBeenCalledTimes(1)
    })

    describe('when the browser restores the page after a redirect', () => {
      const restorePage = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))

      it('mounts a new form that can pay', async () => {
        const { confirm, status } = await mountReady()
        const redirect = deferred<unknown>()
        stripe().confirmPayment.mockReturnValueOnce(redirect.promise)
        void confirm({ returnUrl })
        await flush()

        restorePage(false)
        expect(stripe().log).toEqual(['mount'])
        restorePage(true)
        await flush()
        expect(stripe().log).toEqual(['mount', 'destroy', 'mount'])
        element().emit('ready')

        const second = deferred<unknown>()
        stripe().confirmPayment.mockReturnValueOnce(second.promise)
        const result = confirm({ returnUrl })
        // The end of the old call changes nothing for the new one
        redirect.resolve({ error: { type: 'api_error' } })
        await flush()
        expect(confirm({ returnUrl })).toBe(result)
        second.resolve({ paymentIntent: { id: 'pi_1', status: 'succeeded' } })
        expect(await result).toMatchObject({ ok: true })
        expect(status.value).toBe('ready')
      })

      it('keeps the form when no payment was running', async () => {
        const { unmount } = await mountReady()
        restorePage(true)
        await flush()
        expect(stripe().log).toEqual(['mount'])

        unmount()
        restorePage(true)
        await flush()
        expect(stripe().log).toEqual(['mount', 'destroy'])
      })
    })

    it('does not confirm when the buyer leaves the page during beforeConfirm', async () => {
      const { confirm, unmount } = await mountReady()
      const result = await confirm({ returnUrl, beforeConfirm: unmount })

      expect(result).toMatchObject({ ok: false, cause: { code: 'NUXT_STRIPE_C007' } })
      expect(stripe().confirmPayment).not.toHaveBeenCalled()
      expect(stripe().log).toEqual(['mount', 'destroy'])
    })
  })
})
