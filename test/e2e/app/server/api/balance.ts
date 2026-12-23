export default defineEventHandler(async (event) => {
  const { object } = await useServerStripe(event).balance.retrieve()
  return { object }
})
