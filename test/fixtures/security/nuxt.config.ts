// The tests pass `modules`, because their order matters here
export default defineNuxtConfig({
  security: {
    rateLimiter: { tokensPerInterval: 5 },
  },
})
