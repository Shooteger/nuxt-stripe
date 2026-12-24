export default defineEventHandler((event) => {
  const order = getOrder(getRouterParam(event, 'id'))
  if (!order) throw createError({ statusCode: 404, statusMessage: 'Order not found' })
  return { product: order.product, amount: order.amount, currency: order.currency, status: order.status }
})
