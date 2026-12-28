/** The order that a payment belongs to, for the return page */
export default defineEventHandler(async (event) => {
  const { payment } = getQuery(event)
  for (const { seller, fulfilled, payment: created } of orders.values()) {
    if ((await created)?.id === payment) return { seller, fulfilled }
  }
  throw createError({ statusCode: 404 })
})
