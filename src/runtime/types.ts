import type Stripe from 'stripe'
import type {
  Appearance,
  ConfirmPaymentData,
  PaymentIntent,
  SetupIntent,
  Stripe as BrowserStripe,
  StripeConstructorOptions,
  StripeElements,
  StripeElementsOptionsClientSecret,
  StripePaymentElement,
  StripePaymentElementOptions,
} from '@stripe/stripe-js'
import type { MaybeRefOrGetter, Ref, ShallowRef } from 'vue'
import type { NuxtStripeError, StripeErrorCode } from './errors'

// ServerStripe must be the `stripe` class itself (instance type *and* namespace, for
// `ServerStripe.Account`, `ServerStripe.Event`, ...). Neither works when declared in src/types.ts:
// - `export type { Stripe as ServerStripe } from 'stripe'` (≤ 2.2.0): @nuxt/module-builder drops the
//   rename in dist/types.d.mts (`export { type ServerStripe } from 'stripe'`), so it resolved to `any`
// - `export type ServerStripe = Stripe` (2.2.1): a type alias has no namespace, `ServerStripe.Account` fails (TS2702)
// This file is emitted as dist/runtime/types.d.ts and re-exported with `export *`, which the builder keeps as is.
// test/types/exports.test-d.ts and test/fixtures/basic/server/utils/typed.ts guard this.
export type { Stripe as ServerStripe }

// ---- Errors of this module

// Only as types, the package entry is the Nuxt module. Apps compare `error.code`, not `instanceof`
export type { NuxtStripeError, StripeErrorCode }

// ---- Request event

/**
 * The part of the request event that is used here. Structural on purpose: with `H3Event`, an event
 * typed by another h3 version (a second copy in the project, `nuxt/server`) is rejected by TypeScript.
 */
export interface StripeRequestEvent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: Record<string, any>
}

// ---- Connected account

export interface StripeAccountScope {
  stripeAccount: string
}

// ---- Webhook events

type SnapshotType = Stripe.Event['type']
type ThinEvent = Stripe.V2.Core.EventNotification
type ThinType = Exclude<ThinEvent['type'], SnapshotType>

export type StripeWebhookEventType = SnapshotType | ThinType

export type StripeWebhookEvent<T extends StripeWebhookEventType = StripeWebhookEventType> =
  T extends SnapshotType ? Extract<Stripe.Event, { type: T }>
    : T extends ThinType ? Extract<ThinEvent, { type: T }>
      : never

export interface StripeWebhookContext<E = StripeRequestEvent> {
  /**
   * The connected account of the event. `undefined`: the event belongs to the platform, or its
   * account is not known (then `stripe` throws NUXT_STRIPE_E016).
   *
   * Metadata is written by the account that owns the payment. Compare `account` (also when it is
   * undefined), amount and currency with your own record before you fulfil an order.
   */
  account: string | undefined
  /** Name of the signing secret that matched */
  source: string
  /**
   * Bound to `account`. The same client as `platform` for platform events. A getter: throws
   * NUXT_STRIPE_E016 when the account is not known.
   */
  stripe: Stripe
  /** Client of the platform account */
  platform: Stripe
  livemode: boolean
  /** The request event, for the app's own helpers */
  event: E
}

export type StripeWebhookHandlers<E = StripeRequestEvent> = {
  [T in StripeWebhookEventType]?: (event: StripeWebhookEvent<T>, context: StripeWebhookContext<E>) => unknown
}

export interface StripeWebhookOptions<E = StripeRequestEvent> {
  /**
   * Names from `runtimeConfig.stripe.webhookSecrets`. May be left out only when exactly one secret
   * has a value.
   */
  secrets?: readonly string[]
  /**
   * Prevents that an event is handled twice. A function is called once per delivery, for database
   * clients that need the request event.
   */
  store?: StripeEventStore | ((event: E) => StripeEventStore | Promise<StripeEventStore>)
  on: StripeWebhookHandlers<E>
}

// ---- Event store

export interface StripeEventClaim {
  /** `<source>:<event id>`, thin events with `:thin` at the end: `platform:evt_1`, `platform:evt_1:thin` */
  readonly key: string
  /** Random UUID of this delivery. Only its owner may complete or release the claim */
  readonly token: string
  readonly id: string
  readonly type: string
  readonly account: string | undefined
  readonly source: string
  readonly livemode: boolean
  /** The event as Stripe has signed it, as JSON text. It can contain customer data */
  readonly payload: string
}

export interface StripeEventStore {
  /** Atomic. Returns `run` to exactly one delivery while a lease is active */
  claim(event: StripeEventClaim): Promise<'run' | 'done' | 'busy'>
  /** Does nothing when `token` no longer owns the claim */
  complete(event: StripeEventClaim): Promise<void>
  /** Does nothing when `token` no longer owns the claim */
  release(event: StripeEventClaim, error: unknown): Promise<void>
}

// ---- Server hooks

export type StripeWebhookOutcome =
  | 'handled' | 'unhandled' | 'duplicate' | 'skipped' // 200
  | 'invalid' // 400, 413
  | 'busy' | 'retry' // 409
  | 'failed' // 500

export interface StripeClientHook {
  stripe: Stripe
  stripeAccount: string | undefined
}

export interface StripeRequestHook {
  method: string
  /** Without the query: it can contain e-mail addresses */
  path: string
  /** 0: blocked by the module, or no answer */
  status: number
  requestId: string | undefined
  /** Milliseconds */
  elapsed: number
  /** The account that was really sent */
  stripeAccount: string | undefined
}

export interface StripeWebhookHook {
  /** Path of the request without the query, also when the signature is wrong. The sender chooses it in a route like `[tenant].post.ts` */
  path: string
  id: string | undefined
  type: string | undefined
  account: string | undefined
  source: string | undefined
  livemode: boolean | undefined
  outcome: StripeWebhookOutcome
  status: number
  /** Milliseconds */
  duration: number
}

export interface StripeWebhookErrorHook extends StripeWebhookHook {
  /**
   * `invalid`: a NuxtStripeError without a cause. `failed`: the original error, it can contain
   * customer data.
   */
  error: unknown
  code: StripeErrorCode
}

// ---- Error classification

export type StripeErrorKind = 'customer' | 'retry' | 'account' | 'config' | 'bug'

export interface StripeErrorInfo {
  kind: StripeErrorKind
  /** Safe to show and to send to the browser */
  message: string
  /** Stripe error code, only for kind `customer` */
  code?: string
  requestId?: string
}

// ---- Connect

export type StripeAccountStatus = 'pending' | 'verified' | 'restricted' | 'rejected'

export interface StripeAccountState {
  status: StripeAccountStatus
  requirements: string[]
  deadline: Date | null
}

/** Structural: `stripe` 20.0.0 has no type for v2 accounts */
export interface StripeV2AccountLike {
  id: string
  object: 'v2.core.account'
  closed?: boolean | null
  rejection?: unknown
  requirements?: {
    entries?: { awaiting_action_from: string, description: string, minimum_deadline: { status: string } }[] | null
    summary?: { minimum_deadline?: { time?: string | null } | null } | null
  } | null
  configuration?: {
    merchant?: { capabilities?: { card_payments?: { status: string } | null } | null } | null
    recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status: string } | null } | null } | null } | null
  } | null
}

export type StripeAccountLike = Stripe.Account | Stripe.DeletedAccount | StripeV2AccountLike

// ---- useClientStripe

export type StripeStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface UseClientStripeOptions {
  /** A connected account. While the value is empty nothing is loaded, never the platform */
  stripeAccount?: MaybeRefOrGetter<string | null | undefined>
  locale?: StripeConstructorOptions['locale']
  /** Wins over `stripe.client.load` of the module */
  load?: 'mounted' | 'manual'
}

export interface UseClientStripeReturn {
  /** May be set by hand */
  stripe: Ref<BrowserStripe | null>
  status: Readonly<Ref<StripeStatus>>
  error: Readonly<Ref<NuxtStripeError | null>>
  /** `status === 'loading'` */
  isLoading: Readonly<Ref<boolean>>
  loadStripe(key?: string, options?: StripeConstructorOptions): Promise<BrowserStripe | null>
  retry(): Promise<BrowserStripe | null>
}

// ---- useStripeElements

export interface UseStripeElementsOptions extends Pick<UseClientStripeOptions, 'stripeAccount' | 'locale'> {
  clientSecret: MaybeRefOrGetter<string | null | undefined>
  appearance?: MaybeRefOrGetter<Appearance | undefined>
  element?: 'payment'
  /** Read when the element is created */
  elementOptions?: StripePaymentElementOptions
  /** `fonts`, `loader`, `customerSessionClientSecret`, … Read when Elements is created */
  elementsOptions?: Omit<StripeElementsOptionsClientSecret, 'clientSecret' | 'appearance' | 'locale'>
}

export interface StripeConfirmOptions {
  /** Page that shows the result after a redirect. May be relative to the current page */
  returnUrl: string
  /** Default: `if_required` */
  redirect?: 'if_required' | 'always'
  /**
   * For example billing details that the element does not collect. With a `seti_` secret only
   * `payment_method_data` is used.
   */
  params?: Omit<ConfirmPaymentData, 'return_url'>
  /** Runs after the form is valid and before the payment is confirmed: reserve stock, update the intent */
  beforeConfirm?: () => unknown
}

export type StripeConfirmResult =
  | { ok: true, intent: PaymentIntent | SetupIntent }
  /** `cause`: the original error, also the one of `beforeConfirm` */
  | { ok: false, error: StripeErrorInfo, cause: unknown }

// HTMLElement by another way: this file is also part of server programs, which have no DOM types
type MountTarget = Exclude<Parameters<StripePaymentElement['mount']>[0], string>

export interface UseStripeElementsReturn {
  /** `<div ref="container" />` */
  container: Ref<MountTarget | null>
  /** `ready` after the ready event of the element */
  status: Readonly<Ref<StripeStatus>>
  error: Readonly<Ref<NuxtStripeError | null>>
  elements: Readonly<ShallowRef<StripeElements | null>>
  /** For its events: `watch(element, el => el?.on('change', …))` */
  element: Readonly<ShallowRef<StripePaymentElement | null>>
  confirm(options: StripeConfirmOptions): Promise<StripeConfirmResult>
  retry(): Promise<void>
}
