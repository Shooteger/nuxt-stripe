import type { H3Event } from 'h3'

interface Order {
  id: string
  /** The connected account that gets the money */
  seller: string
  amount: number
  /** One for the whole order, also when the page is opened again or in a second tab */
  payment?: Promise<{ id: string, client_secret: string | null }>
  /** How often the webhook has fulfilled it */
  fulfilled: number
}

export const orders = new Map<string, Order>()

/** The order of this visitor at one seller */
export function useOrder(event: H3Event, seller: string): Order {
  const cart = getCookie(event, 'cart') ?? crypto.randomUUID().slice(0, 8)
  setCookie(event, 'cart', cart)
  const id = `${cart}_${seller}`
  const order = orders.get(id) ?? { id, seller, amount: 2500, fulfilled: 0 }
  orders.set(id, order)
  return order
}
