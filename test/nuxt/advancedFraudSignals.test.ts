import { expect, it, vi } from 'vitest'
import { useClientStripe } from '../../src/runtime/composables/useClientStripe'
import { changeConfig, createFakeLoader } from './fakeStripe'

const stripeJs = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createFakeLoader> }))
vi.mock('@stripe/stripe-js/pure', () => ({ get loadStripe() { return stripeJs.current.loadStripe } }))

// In its own file: Stripe.js takes the parameters once per page, before the first load
it('turns the fraud signals off once, before the first load', async () => {
  const { loadStripe } = (stripeJs.current = createFakeLoader())
  stripeJs.current.reset()
  const restore = changeConfig({ advancedFraudSignals: false })

  const client = useClientStripe()
  await client.loadStripe()
  await client.loadStripe('pk_test_other')
  restore()

  expect(loadStripe).toHaveBeenCalledTimes(2)
  expect(loadStripe.setLoadParameters).toHaveBeenCalledExactlyOnceWith({ advancedFraudSignals: false })
  expect(loadStripe.setLoadParameters.mock.invocationCallOrder[0]).toBeLessThan(loadStripe.mock.invocationCallOrder[0]!)
})
