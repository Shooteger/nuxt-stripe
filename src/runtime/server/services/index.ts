import type { NuxtRequestEvent } from 'nuxt/schema'
import type * as types from '../../types'

export { useServerStripe } from './useServerStripe'
export { createServerStripe } from './createServerStripe'
export { defineStripeWebhook, retryLater } from './defineStripeWebhook'
export { createStripeOnboardingLink, defineStripeAccountSession, getStripeAccountState } from './connect'
export { classifyStripeError } from '../../utils/classifyStripeError'

export type {
  ServerStripe,
  StripeAccountLike,
  StripeAccountScope,
  StripeAccountState,
  StripeAccountStatus,
  StripeClientHook,
  StripeErrorInfo,
  StripeErrorKind,
  StripeEventClaim,
  StripeEventStore,
  StripeRequestEvent,
  StripeRequestHook,
  StripeV2AccountLike,
  StripeWebhookErrorHook,
  StripeWebhookEvent,
  StripeWebhookEventType,
  StripeWebhookHook,
  StripeWebhookOutcome,
} from '../../types'

// With the event type of this server, so handlers can pass `context.event` to their own helpers
export type StripeWebhookContext = types.StripeWebhookContext<NuxtRequestEvent>
export type StripeWebhookHandlers = types.StripeWebhookHandlers<NuxtRequestEvent>
export type StripeWebhookOptions = types.StripeWebhookOptions<NuxtRequestEvent>
