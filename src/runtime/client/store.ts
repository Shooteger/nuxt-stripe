import type { Stripe, StripeConstructorOptions } from '@stripe/stripe-js'
import { markRaw, ref, shallowRef } from 'vue'
import type { Ref, ShallowRef } from 'vue'
import { describeCause, NuxtStripeError } from '../errors'
import type { StripeErrorCode } from '../errors'
import { isAccountId, isPublishableKey } from '../utils/keys'
import { isSecret } from '../utils/secretKey'
import { stableStringify } from '../utils/stable'

/** The Stripe.js instance of one publishable key with one set of options */
export interface StripeEntry {
  readonly key: string | undefined
  readonly options: StripeConstructorOptions
  stripe: ShallowRef<Stripe | null>
  error: ShallowRef<NuxtStripeError | null>
  isLoading: Ref<boolean>
  /** The load in flight, shared by concurrent callers */
  pending?: Promise<Stripe | null>
}

/** Creates an error of this module and logs it, with its cause as text */
export function reportStripeError(code: StripeErrorCode, cause?: unknown): NuxtStripeError {
  const error = new NuxtStripeError(code, undefined, cause === undefined ? undefined : { cause })
  console.error(cause === undefined ? error.message : `${error.message}\n${describeCause(cause)}`)
  return error
}

const hasInvalidAccount = (options: StripeConstructorOptions) =>
  'stripeAccount' in options && !isAccountId(options.stripeAccount)

/**
 * An `undefined` value does not override, except for `stripeAccount`: an empty account has to stay
 * visible, otherwise the platform would be used instead.
 */
export function mergeOptions(...layers: (StripeConstructorOptions | undefined)[]): StripeConstructorOptions {
  const merged: Record<string, unknown> = {}
  for (const layer of layers) {
    for (const [name, value] of Object.entries(layer ?? {})) {
      if (name === 'stripeAccount') merged[name] = value || ''
      else if (value !== undefined) merged[name] = value
    }
  }
  return merged
}

export function useStripeEntry(nuxtApp: object, key: string | undefined, options: StripeConstructorOptions): StripeEntry {
  // On the Nuxt app and not in useState: the instance is not serializable, and Nuxt serializes
  // that state (SSR payload, `reloadNuxtApp({ persistState: true })`)
  const host = nuxtApp as { _stripeClient?: Map<string, StripeEntry> }
  const entries = host._stripeClient ??= new Map()

  const id = stableStringify([key ?? null, options])
  let entry = entries.get(id)
  if (!entry) {
    entry = {
      key,
      // A copy: the options can be reactive and change while Stripe.js loads
      options: JSON.parse(id)[1],
      stripe: shallowRef(null),
      error: shallowRef(hasInvalidAccount(options) ? reportStripeError('NUXT_STRIPE_C004') : null),
      isLoading: ref(false),
    }
    entries.set(id, entry)
  }
  return entry
}

let hasLoadParameters = false

async function createInstance({ key, options }: StripeEntry, advancedFraudSignals: boolean | undefined) {
  // Not the main entry: it adds the script as soon as it is imported, before the parameters are set
  const { loadStripe } = await import('@stripe/stripe-js/pure')
  if (advancedFraudSignals === false && !hasLoadParameters) {
    loadStripe.setLoadParameters({ advancedFraudSignals })
    hasLoadParameters = true
  }
  const instance = await loadStripe(key!, options)
  if (!instance) throw new Error('Stripe.js returned no instance')
  // Otherwise reactive state of the app would wrap it in a proxy, which is another object
  return markRaw(instance)
}

async function load(entry: StripeEntry, advancedFraudSignals: boolean | undefined): Promise<Stripe | null> {
  // Already reported when the entry was created
  if (hasInvalidAccount(entry.options)) return null

  if (!entry.key || !isPublishableKey(entry.key)) {
    // A secret key has its own text: it has to be rolled
    entry.error.value = reportStripeError(!entry.key ? 'NUXT_STRIPE_C001' : isSecret(entry.key) ? 'NUXT_STRIPE_C003' : 'NUXT_STRIPE_C010')
    return null
  }

  entry.error.value = null
  entry.isLoading.value = true
  try {
    const instance = await createInstance(entry, advancedFraudSignals)
    // An instance that was set by hand in the meantime stays
    entry.stripe.value ??= instance
  }
  catch (cause) {
    if (!entry.stripe.value) {
      // What the bundlers throw in place of an optional package that is not installed
      const isMissing = /Could not resolve|Cannot find module/.test(String(cause))
      entry.error.value = reportStripeError(isMissing ? 'NUXT_STRIPE_C005' : 'NUXT_STRIPE_C002', cause)
    }
  }
  finally {
    entry.isLoading.value = false
  }
  return entry.stripe.value
}

/** Never rejects. Loads again after a failure */
export async function loadStripeEntry(entry: StripeEntry, advancedFraudSignals?: boolean): Promise<Stripe | null> {
  if (entry.stripe.value) return entry.stripe.value
  entry.pending ??= load(entry, advancedFraudSignals).finally(() => {
    entry.pending = undefined
  })
  return entry.pending
}
