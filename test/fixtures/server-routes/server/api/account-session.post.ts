import { defineStripeAccountSession } from '#stripe/server'

export default defineStripeAccountSession({
  authorize: () => 'acct_own',
  components: { payments: { enabled: true } },
})
