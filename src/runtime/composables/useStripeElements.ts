import type { PaymentIntent, SetupIntent, StripeElements, StripePaymentElement } from '@stripe/stripe-js'
import { computed, getCurrentInstance, markRaw, onActivated, onDeactivated, onScopeDispose, ref, shallowRef, toRaw, toValue, watch } from 'vue'
import { reportStripeError } from '../client/store'
import type { NuxtStripeError, StripeErrorCode } from '../errors'
import type { StripeConfirmOptions, StripeConfirmResult, StripeStatus, UseStripeElementsOptions, UseStripeElementsReturn } from '../types'
import { classifyStripeError } from '../utils/classifyStripeError'
import { useClientStripe } from './useClientStripe'

const INTENT_SECRET = /^(?:pi|seti)_.+_secret_./
const PAID = ['succeeded', 'processing', 'requires_capture']

function failed(cause: unknown): StripeConfirmResult {
  return { ok: false, error: classifyStripeError(cause), cause }
}

/** The intent of an error that only says that an earlier call has already paid */
function paidIntent(cause: unknown): PaymentIntent | SetupIntent | undefined {
  const { payment_intent, setup_intent } = (cause ?? {}) as { payment_intent?: PaymentIntent, setup_intent?: SetupIntent }
  const intent = payment_intent ?? setup_intent
  return intent && PAID.includes(intent.status) ? intent : undefined
}

function absoluteUrl(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url) return undefined
  try {
    const { href, protocol } = new URL(url, window.location.href)
    return /^https?:$/.test(protocol) ? href : undefined
  }
  catch {
    return undefined
  }
}

/** Mounts the Payment Element into `container` and keeps it in step with the secret and the account */
export function useStripeElements(options: UseStripeElementsOptions): UseStripeElementsReturn {
  const client = useClientStripe(options)

  const container: UseStripeElementsReturn['container'] = shallowRef(null)
  const elements = shallowRef<StripeElements | null>(null)
  const element = shallowRef<StripePaymentElement | null>(null)
  const isReady = ref(false)
  const elementError = shallowRef<NuxtStripeError | null>(null)

  const isActive = ref(true)
  const secret = computed(() => toValue(options.clientSecret))
  const isWanted = computed(() => !!(isActive.value && container.value && secret.value))

  const error = computed(() => isWanted.value ? elementError.value ?? client.error.value : null)
  const status = computed<StripeStatus>(() => {
    if (!isWanted.value) return 'idle'
    if (error.value) return 'error'
    if (isReady.value) return 'ready'
    return client.stripe.value || client.isLoading.value ? 'loading' : 'idle'
  })

  let running: Promise<StripeConfirmResult> | undefined
  let isOutdated = false

  function destroy() {
    const old = element.value
    element.value = null
    elements.value = null
    elementError.value = null
    isReady.value = false
    isOutdated = false
    old?.destroy()
  }

  function mount() {
    if (!isWanted.value || element.value || elementError.value || running) return

    if (!INTENT_SECRET.test(secret.value!)) {
      elementError.value = reportStripeError('NUXT_STRIPE_C006')
      return
    }

    const stripe = client.stripe.value
    if (!stripe) {
      // The watcher below continues when `stripe` is there
      void client.loadStripe()
      return
    }

    const appearance = toRaw(toValue(options.appearance))
    try {
      elements.value = markRaw(stripe.elements({
        ...options.elementsOptions,
        ...(appearance && { appearance }),
        clientSecret: secret.value!,
      }))
      const created = markRaw(elements.value.create('payment', options.elementOptions))
      element.value = created
      created.on('ready', () => {
        if (element.value === created) isReady.value = true
      })
      created.on('loaderror', (event) => {
        if (element.value === created) elementError.value = reportStripeError('NUXT_STRIPE_C008', event.error)
      })
      created.mount(container.value!)
    }
    catch (cause) {
      destroy()
      elementError.value = reportStripeError('NUXT_STRIPE_C008', cause)
    }
  }

  // `sync`: nothing may use the old element after a change, and it has to go before its container
  watch([container, isActive], destroy, { flush: 'sync' })
  watch([secret, client.stripe], ([newSecret], [oldSecret, oldStripe]) => {
    // Stripe.js has only just been loaded: there is nothing of an older instance
    if (newSecret === oldSecret && !oldStripe) return
    if (running) isOutdated = true
    else destroy()
  }, { flush: 'sync' })
  watch([container, isActive, secret, client.stripe], mount, { flush: 'post' })

  watch(() => toValue(options.appearance), (appearance) => {
    elements.value?.update({ appearance: toRaw(appearance) ?? {} })
  }, { deep: true })

  if (getCurrentInstance()) {
    // <KeepAlive> takes the container out of the document, but the template ref does not change
    onActivated(() => {
      isActive.value = true
    })
    onDeactivated(() => {
      isActive.value = false
    })
  }

  // `confirm()` never ends when it leaves the page. The back button can bring back the page as it was
  function onPageshow({ persisted }: PageTransitionEvent) {
    if (!persisted || !running) return
    running = undefined
    destroy()
    mount()
  }
  if (import.meta.client) window.addEventListener('pageshow', onPageshow)

  onScopeDispose(() => {
    if (import.meta.client) window.removeEventListener('pageshow', onPageshow)
    isActive.value = false
    destroy()
  }, true)

  const refuse = (code: StripeErrorCode) => failed(reportStripeError(code))

  async function run({ redirect = 'if_required', params, beforeConfirm }: StripeConfirmOptions, returnUrl: string): Promise<StripeConfirmResult> {
    const stripe = client.stripe.value!
    const current = elements.value!
    const isSetup = secret.value!.startsWith('seti_')

    try {
      // Before any `await`: wallets only open in the tick of the click
      const { error } = await current.submit()
      if (error) return failed(error)
      await beforeConfirm?.()
    }
    catch (cause) {
      return failed(cause)
    }
    // The buyer has left the page in the meantime, or there is a new payment. After this line the
    // payment goes on, whatever changes
    if (isOutdated || elements.value !== current) return refuse('NUXT_STRIPE_C007')

    try {
      // The overloads of Stripe.js are split by `redirect`
      const shared = { elements: current, redirect: redirect as 'if_required' }
      const { payment_method_data } = params ?? {}
      const result = isSetup
        ? await stripe.confirmSetup({ ...shared, confirmParams: { ...(payment_method_data && { payment_method_data }), return_url: returnUrl } })
        : await stripe.confirmPayment({ ...shared, confirmParams: { ...params, return_url: returnUrl } })
      if (result.error) throw result.error
      return { ok: true, intent: 'setupIntent' in result ? result.setupIntent : result.paymentIntent }
    }
    catch (cause) {
      const intent = paidIntent(cause)
      return intent ? { ok: true, intent } : failed(cause)
    }
  }

  /**
   * Validates the form, runs `beforeConfirm` and confirms the payment or the setup. Never rejects.
   * `ok: true` means that Stripe accepted it. Fulfil the order in your webhook, not here.
   */
  function confirm(options: StripeConfirmOptions): Promise<StripeConfirmResult> {
    if (running) return running

    const returnUrl = absoluteUrl(options?.returnUrl)
    if (!returnUrl) return Promise.resolve(refuse('NUXT_STRIPE_C009'))
    if (status.value !== 'ready') return Promise.resolve(refuse('NUXT_STRIPE_C007'))

    const confirmation = running = run(options, returnUrl).finally(() => {
      if (running !== confirmation) return
      running = undefined
      if (isOutdated) destroy()
      mount()
    })
    return confirmation
  }

  /** Loads Stripe.js and the element again after an error */
  async function retry(): Promise<void> {
    if (status.value !== 'error' || running) return
    destroy()
    if (client.error.value) await client.retry()
    mount()
  }

  return { container, status, error, elements, element, confirm, retry }
}
