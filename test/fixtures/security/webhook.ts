import { defineEventHandler } from 'h3'

// A stand-in: these tests are about what reaches the route, not about signatures
export const defineStripeWebhook = (_options: object) => defineEventHandler(() => 'webhook reached')
