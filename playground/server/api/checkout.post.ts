import { useServerStripe } from '#stripe/server'

export default defineEventHandler(async (event) => {
  const { siteUrl } = useRuntimeConfig(event)
  const order = createOrder('poster')

  const session = await useServerStripe(event).checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: { currency: order.currency, unit_amount: order.amount, product_data: { name: order.product } },
    }],
    metadata: { orderId: order.id },
    success_url: `${siteUrl}/orders/${order.id}`,
    cancel_url: siteUrl,
  })

  return { url: session.url }
})
