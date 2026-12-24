export interface StripeMockCall {
  method: string
  path: string
  params: Record<string, unknown>
  account: string | undefined
  idempotencyKey: string | undefined
}

export interface StripeMockReply {
  status?: number
  body: unknown
}

export interface StripeMock {
  url: string
  /** For `stripe.server.options` */
  options: { host: string, port: number, protocol: 'http', maxNetworkRetries: 0 }
  calls: StripeMockCall[]
  /** `on('POST /v1/checkout/sessions', …)`, `:name` matches one segment */
  on(route: string, reply: (call: StripeMockCall) => StripeMockReply | Promise<StripeMockReply>): void
  reset(): void
  close(): Promise<void>
}

/** A local stand-in for api.stripe.com that records every request */
export function createStripeMock(_options?: { port?: number }): Promise<StripeMock> {
  throw new Error('not implemented')
}
