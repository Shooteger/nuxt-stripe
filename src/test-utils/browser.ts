export interface StubConfirmResult {
  error?: object
  status?: string
}

/** The part of a Playwright page that is used here */
export interface StubPage {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  route(url: string | RegExp, handler: (route: any) => unknown): Promise<unknown>
}

export interface StubStripeJsOptions {
  /** Blocks the script, like an ad blocker */
  fail?: boolean
  /** The element reports this error with `loaderror` */
  loadError?: object
  /** An array is used in order, the last one repeats */
  confirm?: StubConfirmResult | StubConfirmResult[]
}

/** Replaces Stripe.js in a Playwright page */
export function stubStripeJs(_page: StubPage, _options?: StubStripeJsOptions): Promise<void> {
  throw new Error('not implemented')
}
