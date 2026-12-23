// What the Stripe.js stub (test/e2e/fixtures.ts) adds to its instances
interface StubInstance {
  id: number
  key: string
  options?: { stripeAccount?: string }
}

export const stub = (stripe: unknown) => stripe as StubInstance | null
