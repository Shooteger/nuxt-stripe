import { Window } from 'happy-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StripeConstructor } from '@stripe/stripe-js'
import { stubStripeJs, type StubStripeJsOptions } from '../../src/test-utils'

const clientSecret = 'pi_1_secret_x'
const page = new Window() as Window & {
  Stripe?: StripeConstructor
  __stripeCalls?: { method: string, args: unknown[], account?: string }[]
}
const location = { assign: vi.fn() }
const container = () => page.document.querySelector('#payment')!

/** Runs the script that a page gets for https://js.stripe.com/… */
async function load(options?: StubStripeJsOptions) {
  let script = ''
  await stubStripeJs({
    route: async (_url, handler) => handler({
      request: () => ({ url: () => 'https://js.stripe.com/endive/stripe.js' }),
      fulfill: (response: { body: string }) => { script = response.body },
    }),
  }, options)
  new Function('window', 'document', 'location', script)(page, page.document, location)
  return page.Stripe!('pk_test_1', { stripeAccount: 'acct_1' })
}

describe('stubStripeJs', () => {
  beforeEach(() => {
    page.document.body.innerHTML = '<div id="payment"></div>'
  })

  it('mounts an element, and records the calls with their account', async () => {
    const stripe = await load()
    const ready = vi.fn()
    const element = stripe.elements({ clientSecret }).create('payment', { layout: 'tabs' })
    element.on('ready', ready)

    element.mount(container() as never)

    await vi.waitFor(() => expect(ready).toHaveBeenCalledWith({ elementType: 'payment' }))
    expect(container().children).toHaveLength(1)
    element.destroy()
    expect(container().children).toHaveLength(0)
    expect(page.__stripeCalls).toEqual([
      { method: 'Stripe', args: ['pk_test_1', { stripeAccount: 'acct_1' }], account: 'acct_1' },
      { method: 'elements', args: [{ clientSecret }], account: 'acct_1' },
      { method: 'create', args: ['payment', { layout: 'tabs' }], account: 'acct_1' },
      { method: 'mount', args: ['payment'], account: 'acct_1' },
      { method: 'destroy', args: ['payment'], account: 'acct_1' },
    ])
  })

  it('reports loadError with loaderror instead of ready', async () => {
    const stripe = await load({ loadError: { message: 'No such payment_intent' } })
    const ready = vi.fn()
    const failed = vi.fn()
    const element = stripe.elements({ clientSecret }).create('payment').on('ready', ready).on('loaderror', failed)

    element.mount('#payment')

    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith({ elementType: 'payment', error: { message: 'No such payment_intent' } }))
    expect(ready).not.toHaveBeenCalled()
  })

  it('is silent after destroy', async () => {
    const stripe = await load()
    const ready = vi.fn()
    const element = stripe.elements({ clientSecret }).create('payment').on('ready', ready)

    element.mount('#payment')
    element.destroy()
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(ready).not.toHaveBeenCalled()
  })

  it('uses the confirm results in order and repeats the last one', async () => {
    const stripe = await load({ confirm: [{ error: { code: 'card_declined' } }, { status: 'processing' }] })
    const elements = stripe.elements({ clientSecret })
    const confirm = () => stripe.confirmPayment({ elements, confirmParams: { return_url: 'https://shop.example/done' }, redirect: 'if_required' })

    expect(await confirm()).toEqual({ error: { code: 'card_declined' } })
    const paid = { paymentIntent: { id: 'pi_1', object: 'payment_intent', client_secret: clientSecret, status: 'processing' } }
    expect(await confirm()).toEqual(paid)
    expect(await confirm()).toEqual(paid)
  })

  it('returns the payment on the page after a redirect', async () => {
    const stripe = await load()
    expect(await stripe.retrievePaymentIntent(clientSecret)).toMatchObject({ paymentIntent: { id: 'pi_1', status: 'succeeded' } })
  })

  it('goes to return_url when redirect is not if_required', async () => {
    const stripe = await load()

    void stripe.confirmSetup({ clientSecret: 'seti_1_secret_x', confirmParams: { return_url: 'https://shop.example/done?order=1' } })

    await vi.waitFor(() => expect(String(location.assign.mock.lastCall?.[0])).toBe(
      'https://shop.example/done?order=1&setup_intent=seti_1&setup_intent_client_secret=seti_1_secret_x&redirect_status=succeeded'))
  })
})
