export default defineEventHandler((event) => {
  const { stripeAccount, state } = requireSeller(event)
  return { stripeAccount, status: state?.status, requirements: state?.requirements ?? [] }
})
