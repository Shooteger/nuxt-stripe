import type { Stripe, StripeConstructorOptions } from '@stripe/stripe-js'
import { useNuxtApp } from 'nuxt/app'
import { computed, getCurrentInstance, onMounted, ref, toValue, watch } from 'vue'
import { loadStripeEntry, mergeOptions, useStripeEntry } from '../client/store'
import { formatStripeMessage } from '../errors'
import type { StripeStatus, UseClientStripeOptions, UseClientStripeReturn } from '../types'

interface ClientStripeConfig {
  publishableKey?: string
  options?: StripeConstructorOptions
  load?: 'mounted' | 'manual' | 'global'
  advancedFraudSignals?: boolean
}

/**
 * The Stripe.js instance for the configured key and options. Callers with the same key and options
 * share one instance, `stripeAccount` and `locale` select another one.
 *
 * When `stripeAccount` changes, `stripe`, `status` and `error` belong to the new account at once.
 */
export function useClientStripe(options: UseClientStripeOptions = {}): UseClientStripeReturn {
  const nuxtApp = useNuxtApp()
  const getConfig = () => (nuxtApp.$config.public.stripe ?? {}) as ClientStripeConfig

  // The property counts, not its value: an account that is not known yet must not mean the platform
  const hasAccount = 'stripeAccount' in options

  function getEntry(key?: string, explicit?: StripeConstructorOptions) {
    const config = getConfig()
    return useStripeEntry(nuxtApp, key ?? config.publishableKey, mergeOptions(
      config.options,
      { locale: options.locale },
      hasAccount ? { stripeAccount: toValue(options.stripeAccount) ?? undefined } : undefined,
      explicit,
    ))
  }

  const current = computed(() => {
    if (import.meta.server || (hasAccount && !toValue(options.stripeAccount))) return undefined
    return getEntry()
  })

  // The server always renders `idle`. Stripe.js can be further than that when this component
  // hydrates (`load: 'global'`, lazy hydration), so its state is shown after the mount. A plugin or
  // a store has no component: there it is shown when the whole page is hydrated.
  const instance = getCurrentInstance()
  const isHydrating = ref(!!(instance ? instance.vnode.el : nuxtApp.isHydrating && nuxtApp.payload.serverRendered))
  const visible = computed(() => isHydrating.value ? undefined : current.value)

  const status = computed<StripeStatus>(() => {
    const entry = visible.value
    if (entry?.stripe.value) return 'ready'
    if (entry?.error.value) return 'error'
    return entry?.isLoading.value ? 'loading' : 'idle'
  })

  const stripe = computed<Stripe | null>({
    get: () => visible.value?.stripe.value ?? null,
    set(value) {
      if (current.value) {
        current.value.stripe.value = value
        current.value.error.value = null
      }
      else if (hasAccount) {
        console.warn(formatStripeMessage('NUXT_STRIPE_C004'))
      }
    },
  })

  let isRequested = false

  /**
   * Without arguments this loads the instance behind `stripe`. With another key or other options,
   * which are merged over the configured ones, it returns a separate instance and leaves `stripe`,
   * `status` and `error` alone. Resolves `null` on the server and when Stripe.js cannot be loaded.
   */
  async function loadStripe(key?: string, explicit?: StripeConstructorOptions): Promise<Stripe | null> {
    if (import.meta.server) return null

    // `@click="loadStripe"` passes the click event
    if (typeof key !== 'string') key = undefined
    if (explicit === null || typeof explicit !== 'object') explicit = undefined

    const isOwn = key === undefined && !explicit
    if (isOwn) isRequested = true
    const entry = isOwn ? current.value : getEntry(key, explicit)
    return entry ? loadStripeEntry(entry, getConfig().advancedFraudSignals) : null
  }

  // Elsewhere (plugins, middleware) onMounted would only warn and never run
  if (instance) {
    onMounted(() => {
      isHydrating.value = false
      if ((options.load ?? getConfig().load) !== 'manual') void loadStripe()
    })
  }
  else if (isHydrating.value) {
    nuxtApp.hooks.hookOnce('app:suspense:resolve', () => {
      isHydrating.value = false
    })
  }

  if (import.meta.client && hasAccount) {
    watch(current, () => {
      if (isRequested) void loadStripe()
    })
  }

  return {
    stripe,
    status,
    error: computed(() => visible.value?.error.value ?? null),
    isLoading: computed(() => status.value === 'loading'),
    loadStripe,
    retry: () => loadStripe(),
  }
}
