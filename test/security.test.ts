import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { $fetch, fetch, setup } from '@nuxt/test-utils'
import type { NuxtConfig } from '@nuxt/schema'
import { mockStripeEvent, signStripeEvent } from '../src/test-utils'

const stripeModule = fileURLToPath(new URL('../src/module.ts', import.meta.url))
const securityModules = ['nuxt-security', 'nuxt-csurf']

const sign = (object: Record<string, unknown>) => signStripeEvent(mockStripeEvent('charge.succeeded', { object }), 'whsec_platform')
const plain = await sign({})
// Refused by the XSS validator
const withScript = await sign({ description: '<script>alert(1)</script>' })

// The rate limiter counts per address, so every test starts with its own full quota
let clients = 0
const newClient = () => ({ 'x-forwarded-for': `10.0.0.${++clients}` })

async function post(path: string, headers: Record<string, string>, delivery = withScript) {
  const response = await fetch(path, { method: 'POST', body: delivery.body, headers: { ...delivery.headers, ...headers } })
  return response.status
}

async function postMany(path: string, headers: Record<string, string>, delivery?: typeof plain) {
  const statuses: number[] = []
  for (let i = 0; i < 8; i++) statuses.push(await post(path, headers, delivery))
  return statuses
}

async function csrfHeaders() {
  const page = await fetch('/', { headers: newClient() })
  const token = /name="csrf-token" content="([^"]+)"/.exec(await page.text())![1]!
  return { 'csrf-token': token, 'cookie': page.headers.get('set-cookie')!.split(';')[0]! }
}

async function directive(name: string) {
  const policy = (await fetch('/', { headers: newClient() })).headers.get('content-security-policy')!
  return policy.split(';').map(part => part.trim()).find(part => part.startsWith(`${name} `))
}

const ALL_200 = Array.from({ length: 8 }, () => 200)

describe.each([
  { order: 'before', modules: [stripeModule, ...securityModules] },
  { order: 'after', modules: [...securityModules, stripeModule] },
])('nuxt-security and nuxt-csurf, module $order them', ({ modules }) => {
  describe.each(['auto', undefined, false] as const)('security: %s', async (security) => {
    await setup({
      rootDir: fileURLToPath(new URL('./fixtures/security', import.meta.url)),
      nuxtConfig: { modules, stripe: { security } } as NuxtConfig,
    })

    if (security === 'auto') {
      it('lets every delivery reach the webhook', async () => {
        expect(await postMany('/api/stripe/webhook', newClient())).toEqual(ALL_200)
      })

      it('allows Stripe.js in the policy and keeps what was there', async () => {
        expect(await directive('script-src')).toMatch(/^script-src 'self' https: 'unsafe-inline' 'strict-dynamic' 'nonce-[^']+' https:\/\/js\.stripe\.com /)
        expect(await directive('img-src')).toBe('img-src \'self\' data: https://*.stripe.com')
        // Neither these nor default-src exist by default, so nothing blocks Stripe there
        expect(await directive('frame-src')).toBeUndefined()
        expect(await directive('connect-src')).toBeUndefined()
      })
    }
    else {
      it('changes nothing: the webhook stays blocked and the policy as it was', async () => {
        expect(await post('/api/stripe/webhook', newClient(), plain)).toBe(403)
        expect(await post('/api/stripe/webhook', { ...newClient(), ...await csrfHeaders() })).toBe(400)
        expect(await directive('img-src')).toBe('img-src \'self\' data:')
      })
    }

    it.each([
      '/api/stripe/refund',
      '/api/stripe/connect/refund',
      // A webhook, but its rule would open /connect/refund too
      '/api/stripe/connect/acme',
      // Not the webhook next to it, but a rule for that one would apply here
      '/api/shop/Webhook',
    ])('keeps CSRF, XSS and rate limit of %s', async (path) => {
      const csrf = await csrfHeaders()

      expect(await post(path, newClient(), plain)).toBe(403)
      expect(await post(path, { ...newClient(), ...csrf })).toBe(400)
      expect(await postMany(path, { ...newClient(), ...csrf }, plain)).toEqual([200, 200, 200, 200, 200, 200, 429, 429])
    })

    it('still renders the page', async () => {
      expect(await $fetch<string>('/', { headers: newClient() })).toContain('Security fixture')
    })
  })
})
