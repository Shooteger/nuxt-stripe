import { signStripeEvent } from '../../src/test-utils'
import { expect, open, test } from './fixtures'
import { startBuild } from './utils'

const OTHER = 'https://other.example/e2e'

test.describe('security: auto with nuxt-security', () => {
  test.use({ expectedConsole: /https:\/\/other\.example\// })

  test('the browser lets Stripe through the policy, and no other host', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('security')
    const answered: string[] = []
    await page.context().route(/^https:\/\/[a-z.]+\/e2e\//, (route) => {
      answered.push(route.request().url())
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: '' })
    })
    await page.addInitScript(() => {
      const violations: string[] = []
      Object.assign(window, { violations })
      document.addEventListener('securitypolicyviolation', event => violations.push(`${event.effectiveDirective} ${event.blockedURI}`))
    })
    const violations = () => page.evaluate(() => [...(window as unknown as { violations: string[] }).violations].sort())

    await open(page, url)
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild')
    expect(stripeJs.requests).toHaveLength(1)
    expect(await violations()).toEqual([])

    const use = (urls: Record<'script' | 'iframe' | 'img' | 'fetch', string[]>) => page.evaluate(({ fetch: requests, ...elements }) => {
      for (const [tag, sources] of Object.entries(elements)) {
        for (const src of sources) document.body.append(Object.assign(document.createElement(tag), { src }))
      }
      for (const url of requests) fetch(url).catch(() => {})
    }, urls)

    const stripe = {
      script: ['https://js.stripe.com/e2e/script', 'https://m.js.stripe.com/e2e/script'],
      iframe: ['https://js.stripe.com/e2e/frame', 'https://m.js.stripe.com/e2e/frame', 'https://hooks.stripe.com/e2e/frame'],
      img: ['https://q.stripe.com/e2e/img'],
      fetch: ['https://api.stripe.com/e2e/fetch'],
    }
    await use(stripe)
    await expect.poll(() => [...answered].sort()).toEqual(Object.values(stripe).flat().sort())
    expect(await violations()).toEqual([])

    await use({ script: [`${OTHER}/script`], iframe: [`${OTHER}/frame`], img: [`${OTHER}/img`], fetch: [`${OTHER}/fetch`] })
    await expect.poll(violations).toEqual([
      `connect-src ${OTHER}/fetch`,
      // Without the path
      'frame-src https://other.example',
      `img-src ${OTHER}/img`,
      `script-src-elem ${OTHER}/script`,
    ])
    expect(answered.filter(url => url.startsWith(OTHER))).toEqual([])
  })

  test('only the webhook route gets past the XSS validator and the rate limiter', async ({ cleanup }) => {
    // Its own server, because this uses up the limit
    const server = await startBuild('security')
    cleanup(server.stop)
    const html = '<script>alert(1)</script>'
    const event = { id: 'evt_html', object: 'event', type: 'charge.succeeded', livemode: false, account: 'acct_1', data: { object: { id: 'ch_1', object: 'charge', description: html } } }
    const webhook = async () => (await fetch(`${server.url}/api/webhook`, { method: 'POST', ...await signStripeEvent(event as never, 'whsec_fakeConnect') })).status
    const other = async (body: object) => (await fetch(`${server.url}/api/reserve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
    // More than the 150 requests that nuxt-security allows
    const often = async (send: () => Promise<number>) => new Set(await Promise.all(Array.from({ length: 160 }, send)))

    expect(await other({ description: html })).toBe(400)
    expect(await often(webhook)).toEqual(new Set([200]))
    expect(await often(() => other({}))).toEqual(new Set([200, 429]))
  })
})
