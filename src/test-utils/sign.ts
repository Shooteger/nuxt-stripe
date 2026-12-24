/** Signs a webhook body like Stripe does. Use: `fetch(url, { method: 'POST', ...await signStripeEvent(event, secret) })` */
export function signStripeEvent(
  _payload: string | object,
  _secret: string,
  _options?: { timestamp?: number },
): Promise<{ body: string, headers: Record<string, string> }> {
  throw new Error('not implemented')
}
