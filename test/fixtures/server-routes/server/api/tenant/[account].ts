import { defineEventHandler, getRouterParam } from 'h3'
import { useServerStripe } from '#stripe/server'
import { log } from '../../utils/log'

export default defineEventHandler(async (event) => {
  const account = getRouterParam(event, 'account')!
  const created = log.length
  const stripe = useServerStripe(event, { stripeAccount: account })
  // The hook has already run
  const isHookSync = log.length === created + 1

  const customer = await stripe.customers.retrieve(`cus_${account}`)
  const other = await stripe.customers.create({ name: 'A' }, { stripeAccount: 'acct_other' }).catch(error => error.code)
  return { id: customer.id, other, isHookSync }
})
