// Like a plugin that loads the environment from a secrets manager: too late for the check at startup
export default () => {
  const { LATE_PUBLISHABLE_KEY } = process.env
  if (LATE_PUBLISHABLE_KEY) process.env.NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = LATE_PUBLISHABLE_KEY
}
