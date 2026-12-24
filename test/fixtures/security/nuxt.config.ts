// The tests pass `modules`, because their order matters here
export default defineNuxtConfig({
  stripe: {
    server: { secretKey: 'sk_test_fixture', webhookSecrets: { platform: 'whsec_platform' } },
    client: { publishableKey: 'pk_test_fixture' },
  },
  security: {
    rateLimiter: { tokensPerInterval: 5 },
  },
})
