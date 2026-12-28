import { createStripeOnboardingLink, getStripeAccountState, useServerStripe } from '#stripe/server'

// The account is the one of the signed-in seller. An account id in the request would let anybody
// open the onboarding of somebody else.
export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  const seller = requireSeller(event)

  if (!seller.stripeAccount) {
    const account = await useServerStripe(event).accounts.create({
      controller: {
        fees: { payer: 'account' },
        losses: { payments: 'stripe' },
        requirement_collection: 'stripe',
        stripe_dashboard: { type: 'full' },
      },
    })
    seller.stripeAccount = account.id
    seller.state = getStripeAccountState(account)
  }

  setResponseHeader(event, 'cache-control', 'no-store')
  const { url } = await createStripeOnboardingLink(event, {
    account: seller.stripeAccount,
    returnUrl: `${siteUrl}/connect`,
    refreshUrl: `${siteUrl}/connect/refresh`,
  })
  return { url }
})
