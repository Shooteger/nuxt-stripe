import { randomUUID } from 'node:crypto'
import type { H3Event } from 'h3'
import type { StripeAccountState } from '../../../src/types'

// A real app keeps all of this in its database

export interface Order {
  id: string
  product: string
  amount: number
  currency: string
  /** The seller's account, or undefined when the platform sells */
  account: string | undefined
  status: 'open' | 'paid'
}

const products = {
  poster: { name: 'Poster', amount: 2500, currency: 'eur' },
  postcard: { name: 'Postcard of a seller', amount: 1200, currency: 'eur' },
}

const orders = new Map<string, Order>()

// The price comes from the server, never from the browser
export function createOrder(product: keyof typeof products, account?: string): Order {
  const { name, amount, currency } = products[product]
  const order: Order = { id: randomUUID(), product: name, amount, currency, account, status: 'open' }
  orders.set(order.id, order)
  return order
}

export function getOrder(id: string | undefined): Order | undefined {
  return orders.get(id ?? '')
}

/**
 * Marks an order as paid. The order id comes from metadata, which every connected account can write
 * into its own payments, so the account and the amount have to match the order as well.
 */
export function payOrder(id: string | undefined, paid: { account: string | undefined, amount: number | null, currency: string | null }): void {
  const order = getOrder(id)
  if (!order) return
  if (order.account !== paid.account || order.amount !== paid.amount || order.currency !== paid.currency) {
    console.warn(`A payment does not match the order ${order.id}`)
    return
  }
  order.status = 'paid'
}

export interface Seller {
  stripeAccount?: string
  state?: StripeAccountState
}

const seller: Seller = {}

/** The seller who is signed in. A real app reads the session of `event` here and throws a 401 */
export function requireSeller(_event: H3Event): Seller {
  return seller
}

export function findSellerByAccount(account: string | undefined): Seller | undefined {
  return account && account === seller.stripeAccount ? seller : undefined
}
