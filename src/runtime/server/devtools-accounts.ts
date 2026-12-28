import { getStripeAccountState } from './account-state'
import type { ServerAdapter } from './adapter'
import { platformClient } from './client'
import type { StripeAccountLike, StripeAccountStatus, StripeV2AccountLike } from '../types'

export type StripeAccountApi = 'v1' | 'v2'

/** What the DevTools show of an account. Nothing else of it leaves the server: no name, e-mail or bank account */
export interface StripeAccountReport {
  id: string
  api: StripeAccountApi
  /** Missing in the list of v2 accounts, Stripe does not send the needed fields there */
  state?: {
    status: StripeAccountStatus
    charges: boolean
    payouts: boolean
    /** Names of fields */
    requirements: string[]
    deadline?: number
  }
}

interface V2Account {
  id: string
  object: 'v2.core.account'
  configuration?: Partial<Record<'merchant' | 'recipient', {
    capabilities?: { card_payments?: Capability, stripe_balance?: { payouts?: Capability } | null } | null
  } | null>> | null
}
type Capability = { status: string } | null

const PAGE = 10

/** The id of a person is part of the name of a field, and a text that is no name of a field can be anything */
function fieldName(name: string): string {
  return /^[\w.[\]-]{1,100}$/.test(name) ? name.replace(/person_\w+/, 'person') : 'other'
}

function report(account: StripeAccountLike): StripeAccountReport {
  const { status, requirements, deadline } = getStripeAccountState(account)
  let charges: boolean, payouts: boolean
  if (account.object === 'v2.core.account') {
    const { merchant, recipient } = (account as V2Account).configuration ?? {}
    charges = merchant?.capabilities?.card_payments?.status === 'active'
    payouts = [merchant, recipient].some(configuration => configuration?.capabilities?.stripe_balance?.payouts?.status === 'active')
  }
  else {
    const { charges_enabled, payouts_enabled } = account as { charges_enabled?: boolean, payouts_enabled?: boolean }
    charges = !!charges_enabled
    payouts = !!payouts_enabled
  }
  return {
    id: account.id,
    api: account.object === 'v2.core.account' ? 'v2' : 'v1',
    state: { status, charges, payouts, requirements: [...new Set(requirements.map(fieldName))], deadline: deadline?.getTime() },
  }
}

/** Asks Stripe for one account, or for the first ones of the platform */
export async function readAccounts(adapter: ServerAdapter, api: StripeAccountApi, id?: string): Promise<StripeAccountReport[]> {
  const stripe = platformClient(adapter)
  if (api === 'v1') {
    return id ? [report(await stripe.accounts.retrieve(id))] : (await stripe.accounts.list({ limit: PAGE })).data.map(report)
  }

  const accounts = stripe.v2?.core?.accounts
  if (!accounts) throw new Error('The installed version of stripe has no v2 accounts. Update stripe.')
  if (!id) return (await accounts.list({ limit: PAGE })).data.map(({ id }) => ({ id, api }))
  const account = await accounts.retrieve(id, { include: ['requirements', 'configuration.merchant', 'configuration.recipient'] })
  const { closed, rejection, configuration } = account as unknown as StripeV2AccountLike
  if (!closed && !rejection && !configuration?.merchant && !configuration?.recipient) {
    // In v2, customers are accounts too
    throw new Error('This account cannot take payments or receive transfers, it is probably a customer. So it has no state.')
  }
  return [report(account as unknown as StripeAccountLike)]
}
