import type { StripeConstructor } from '@stripe/stripe-js'

type Listener = (payload?: unknown) => void

// Takes the place of the script from js.stripe.com: @stripe/stripe-js does not load it when
// `window.Stripe` exists. Only the parts that `useStripeElements` needs.
function createElement() {
  const listeners: Record<string, Listener[]> = {}
  const root = document.createElement('div')
  root.innerHTML = `<label>Card (fake Stripe.js)
    <select>
      <option value="works">4242 4242 4242 4242, works</option>
      <option value="declined">4000 0000 0000 0002, is declined</option>
    </select>
  </label>`

  const element = {
    root,
    mount(target: string | HTMLElement) {
      const container = typeof target === 'string' ? document.querySelector(target) : target
      container?.append(root)
      setTimeout(() => listeners.ready?.forEach(listener => listener({ elementType: 'payment' })), 300)
    },
    on(name: string, listener: Listener) {
      (listeners[name] ??= []).push(listener)
      return element
    },
    once: (name: string, listener: Listener) => element.on(name, listener),
    off(name: string, listener?: Listener) {
      listeners[name] = listener ? (listeners[name] ?? []).filter(other => other !== listener) : []
      return element
    },
    update() {},
    unmount: () => root.remove(),
    destroy: () => root.remove(),
  }
  return element
}

const intentUrl = (clientSecret: string) => `/__fake-stripe/payment/${clientSecret.split('_secret_')[0]}`

function fakeStripe() {
  return {
    elements({ clientSecret }: { clientSecret: string }) {
      let element: ReturnType<typeof createElement> | undefined
      return {
        clientSecret,
        create: () => (element = createElement()),
        getElement: () => element ?? null,
        update() {},
        submit: async () => ({ selectedPaymentMethod: 'card' }),
        card: () => element?.root.querySelector('select')?.value,
      }
    },
    async confirmPayment({ elements, clientSecret = elements.clientSecret }: { elements: { clientSecret: string, card(): string | undefined }, clientSecret?: string }) {
      return $fetch(intentUrl(clientSecret), { method: 'POST', body: { card: elements.card() } })
    },
    async retrievePaymentIntent(clientSecret: string) {
      return { paymentIntent: await $fetch(intentUrl(clientSecret)) }
    },
  }
}

export default defineNuxtPlugin(() => {
  // The version is the release that @stripe/stripe-js 10 expects, it warns about another one
  window.Stripe = Object.assign(fakeStripe, { version: 'endive' }) as unknown as StripeConstructor
})
