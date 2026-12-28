/// <reference lib="dom" />
import { vi } from 'vitest'
import { nextTick } from 'vue'
import { useNuxtApp, useRuntimeConfig } from 'nuxt/app'

type Handler = (event?: unknown) => void

export class FakeElement {
  handlers: Record<string, Handler[]> = {}
  container: unknown
  isDestroyed = false

  constructor(public type: string, public options: unknown, private log: string[]) {}

  on(name: string, handler: Handler) {
    (this.handlers[name] ??= []).push(handler)
    return this
  }

  emit(name: string, event?: unknown) {
    this.handlers[name]?.forEach(handler => handler(event))
  }

  mount(container: unknown) {
    this.container = container
    this.log.push('mount')
  }

  destroy() {
    if (this.isDestroyed) throw new Error('This Element has already been destroyed')
    this.isDestroyed = true
    this.log.push('destroy')
  }
}

/** Stands in for the Stripe.js instance. A class like the real one, so identity checks are meaningful */
export class FakeStripe {
  created: FakeElement[] = []
  /** Every call in order, over all elements */
  log: string[] = []

  submit = vi.fn(async (): Promise<{ error?: unknown }> => ({}))
  update = vi.fn()
  elementsOptions = vi.fn()
  confirmPayment = vi.fn(async (_options: unknown): Promise<unknown> => ({ paymentIntent: { id: 'pi_1', status: 'succeeded' } }))
  confirmSetup = vi.fn(async (_options: unknown): Promise<unknown> => ({ setupIntent: { id: 'seti_1', status: 'succeeded' } }))

  constructor(public key: string, public options: Record<string, unknown>) {}

  elements(options: unknown) {
    this.elementsOptions(options)
    return {
      submit: this.submit,
      update: this.update,
      create: (type: string, elementOptions: unknown) => {
        const element = new FakeElement(type, elementOptions, this.log)
        this.created.push(element)
        return element
      },
    }
  }

  get element() {
    return this.created.at(-1)!
  }
}

export interface PendingLoad {
  instance: FakeStripe
  resolve: () => void
  reject: (error: unknown) => void
}

/** The `loadStripe` of the mocked @stripe/stripe-js/pure. With `isManual` the test settles each load */
export function createFakeLoader() {
  const state = {
    isManual: false,
    pending: [] as PendingLoad[],
    instances: [] as FakeStripe[],
    loadStripe: Object.assign(vi.fn(), { setLoadParameters: vi.fn() }),
    reset() {
      state.isManual = false
      state.pending = []
      state.instances = []
      state.loadStripe.mockReset()
      state.loadStripe.mockImplementation((key: string, options: Record<string, unknown>) => {
        const instance = new FakeStripe(key, options)
        state.instances.push(instance)
        if (!state.isManual) return Promise.resolve(instance)
        return new Promise((resolve, reject) => {
          state.pending.push({ instance, resolve: () => resolve(instance), reject })
        })
      })
      // The composables keep their state on the Nuxt app, which all tests of a file share
      delete (useNuxtApp() as { _stripeClient?: unknown })._stripeClient
    },
  }
  return state
}

/** Lets mounted hooks, the dynamic import and promise chains run */
export async function flush() {
  for (let i = 0; i < 3; i++) {
    await vi.dynamicImportSettled()
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
}

interface StripeConfig {
  publishableKey: string
  options: Record<string, unknown>
  load: string
  advancedFraudSignals: boolean
}

/** Changes the public config, returns a function that restores it */
export function changeConfig(changes: Partial<StripeConfig>) {
  const config = useRuntimeConfig().public.stripe as StripeConfig
  const before = { ...config }
  Object.assign(config, changes)
  return () => Object.assign(config, before)
}
