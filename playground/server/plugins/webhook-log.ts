export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('stripe:webhook', (entry) => {
    webhookLog.unshift(entry)
    webhookLog.length = Math.min(webhookLog.length, 20)
  })
})
