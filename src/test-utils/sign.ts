/** Signs a webhook body like Stripe does. Use: `fetch(url, { method: 'POST', ...await signStripeEvent(event, secret) })` */
export async function signStripeEvent(
  payload: string | object,
  secret: string,
  options: { timestamp?: number } = {},
): Promise<{ body: string, headers: Record<string, string> }> {
  if (!secret.trim()) throw new Error('signStripeEvent needs a signing secret, for example \'whsec_test\'')

  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000)

  // Web Crypto instead of the SDK, so a test does not check the SDK with itself
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${body}`)))
  const hex = Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('')

  return { body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${hex}` } }
}
