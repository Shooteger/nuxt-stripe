export default defineEventHandler(async (event) => {
  const { seller } = await readBody<{ seller: string }>(event)
  const order = useOrder(event, seller)
  order.payment ??= useServerStripe(event, { stripeAccount: seller }).paymentIntents.create({
    amount: order.amount,
    currency: 'eur',
    metadata: { order: order.id },
  })
  return { seller, clientSecret: (await order.payment).client_secret }
})
