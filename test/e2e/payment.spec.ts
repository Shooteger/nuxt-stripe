import type { Page } from '@playwright/test'
import { createStripeMock, mockStripeEvent, signStripeEvent } from '../../src/test-utils'
import type { StripeMock } from '../../src/test-utils'
import { test as base, expect, markDocument, navigate, open, StripeJs } from './fixtures'
import type { Mode } from './utils'

const DECLINED = { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' }

interface Shop {
  url: string
  /** The requests for payments. Nuxt also prefetches pages that ask for the balance */
  payments: () => StripeMock['calls']
  /** The answer to the requests of the webhook handler waits until the returned function is called */
  holdWebhook: () => () => void
  /** Delivers `payment_intent.succeeded`, resolves with the status of the answer */
  deliver: (payment: string, seller: string) => Promise<number>
}

/** A whole shop: the pages of test/e2e/app, its server, and Stripe behind both */
const test = base.extend<{ openShop: (mode?: Mode) => Promise<Shop> }, { stripeApi: StripeMock }>({
  // eslint-disable-next-line no-empty-pattern
  stripeApi: [async ({}, use) => {
    const stripeApi = await createStripeMock()
    await use(stripeApi)
    await stripeApi.close()
  }, { scope: 'worker' }],

  openShop: async ({ page, serve, stripeApi }, use) => {
    stripeApi.reset()
    stripeApi.on('GET /v1/balance', () => ({ body: { object: 'balance' } }))
    let webhookGate: Promise<unknown> = Promise.resolve()
    const intent = (id: string) => ({ id, object: 'payment_intent', amount: 2500, metadata: { order: id.slice(3) } })
    stripeApi.on('POST /v1/payment_intents', ({ params }) => {
      const id = `pi_${(params.metadata as { order: string }).order}`
      return { body: { ...intent(id), client_secret: `${id}_secret_x` } }
    })
    stripeApi.on('GET /v1/payment_intents/:id', async ({ path }) => {
      await webhookGate
      return { body: intent(path.split('/').at(-1)!) }
    })

    await use(async (mode = 'hybrid') => {
      const env = { NUXT_STRIPE_OPTIONS_PORT: String(stripeApi.options.port) }
      const server = await serve(mode === 'static' ? 'hybrid' : mode, env)
      const { url } = mode === 'static' ? await serve('static') : server
      if (mode === 'static') {
        // The host of a static site passes requests for the API on to a server
        await page.context().route(`${url}/api/**`, async route =>
          route.fulfill({ response: await route.fetch({ url: route.request().url().replace(url, server.url) }) }))
      }
      return {
        url,
        payments: () => stripeApi.calls.filter(({ path }) => path.startsWith('/v1/payment_intents')),
        holdWebhook: () => {
          let release = () => {}
          webhookGate = new Promise<void>(done => release = done)
          return release
        },
        deliver: async (payment, seller) => {
          const event = mockStripeEvent('payment_intent.succeeded', { id: `evt_${payment}`, account: seller, object: { id: payment } })
          const response = await fetch(`${server.url}/api/webhook`, { method: 'POST', ...await signStripeEvent(event, 'whsec_fakeConnect') })
          return response.status
        },
      }
    })
  },
})

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const container = (page: Page) => page.getByTestId('container')
const result = (page: Page) => page.getByTestId('result')
const expectStatus = (page: Page, status: string) => expect(page.getByTestId('status')).toHaveText(status)

/** The next 3-D Secure payment goes to a page of a bank first, on another origin */
async function useBank(page: Page) {
  const html = (body: string) => ({ contentType: 'text/html', body })
  // Not with a 302: Playwright does not intercept the target of a redirect
  await page.context().route(/\/paid[^?]*\?payment_intent=/, route =>
    route.fulfill(html(`<script>location.replace('https://bank.test/?back=' + encodeURIComponent(location.href))</script>`)), { times: 1 })
  await page.context().route('https://bank.test/**', route =>
    route.fulfill(html(`<a>Approve</a><script>document.querySelector('a').href = new URLSearchParams(location.search).get('back')</script>`)))
}

for (const { mode = 'hybrid', path, returnPath = path.replace('pay', 'paid') } of [
  { path: '/pay' },
  { path: '/pay', mode: 'spa' },
  { path: '/pay', mode: 'static' },
  { path: '/pay-prerendered' },
  { path: '/pay-swr' },
  { path: '/pay-isr' },
  { path: '/pay-client-only' },
  // The server redirects the return page
  { path: '/pay-moved', returnPath: '/paid' },
] as { mode?: Mode, path: string, returnPath?: string }[]) {
  test(`${path} (${mode}): a declined card, 3-D Secure, and one order for a webhook that comes several times`, async ({ openShop, page, stripeJs }) => {
    const shop = await openShop(mode)
    await stripeJs.install({ confirm: [{ error: DECLINED }, {}] })
    await useBank(page)

    await open(page, shop.url + path)
    await expectStatus(page, 'ready')
    await click(page, 'Pay with 3-D Secure')
    await expect(result(page)).toHaveText('customer: Your card was declined.')
    await click(page, 'Pay with 3-D Secure')

    const approve = page.getByRole('link', { name: 'Approve' })
    const [payment] = /pi_\w+_acct_1/.exec(await approve.getAttribute('href') ?? '')!
    await approve.click()
    await expect(page.getByTestId('payment')).toHaveText('succeeded')
    await expect(page.getByTestId('order')).toHaveText('fulfilled 0')
    expect(new URL(page.url()).pathname).toBe(returnPath)
    expect(await stripeJs.allCalls()).toEqual([
      { method: 'Stripe', args: [expect.stringMatching(/^pk_test_/), { stripeAccount: 'acct_1' }], account: 'acct_1' },
      { method: 'retrievePaymentIntent', args: [`${payment}_secret_x`], account: 'acct_1' },
    ])

    const release = shop.holdWebhook()
    const first = shop.deliver(payment, 'acct_1')
    await expect.poll(() => shop.payments().at(-1)?.method).toBe('GET')
    // While the handler runs
    expect(await Promise.all([shop.deliver(payment, 'acct_1'), shop.deliver(payment, 'acct_1')])).toEqual([409, 409])
    release()
    expect(await first).toBe(200)
    expect(await shop.deliver(payment, 'acct_1')).toBe(200)

    await page.reload()
    await expect(page.getByTestId('payment')).toHaveText('succeeded')
    await expect(page.getByTestId('order')).toHaveText('fulfilled 1')
    expect(shop.payments()).toMatchObject([
      { method: 'POST', path: '/v1/payment_intents', account: 'acct_1', params: { amount: '2500' } },
      { method: 'GET', path: `/v1/payment_intents/${payment}`, account: 'acct_1' },
    ])
  })
}

test('the way back from the bank leads to a new form for the same payment', async ({ openShop, page }) => {
  const shop = await openShop()
  await useBank(page)
  await open(page, `${shop.url}/pay`)
  await expectStatus(page, 'ready')
  await click(page, 'Pay with 3-D Secure')
  await expect(page.getByRole('link', { name: 'Approve' })).toBeVisible()

  await page.goBack()
  await expectStatus(page, 'ready')
  await click(page, 'Pay')
  await expect(result(page)).toHaveText(/^pi_\w+_acct_1 succeeded$/)
  expect(shop.payments()).toHaveLength(1)
})

for (const path of ['/pay', '/pay-kept']) {
  test(`${path} has one working form after going back and forward`, async ({ openShop, page, stripeJs }) => {
    const { url } = await openShop()
    await open(page, url)
    const isSameDocument = await markDocument(page)
    await navigate(page, path)
    await expectStatus(page, 'ready')
    await navigate(page, '/plain')

    await page.goBack()
    await expectStatus(page, 'ready')
    await page.goForward()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('/plain')
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(path)
    await expectStatus(page, 'ready')

    await expect(container(page)).toHaveText('Stripe.js stub: payment')
    await click(page, 'Pay')
    await expect(result(page)).toHaveText(/succeeded$/)
    const count = (name: string, calls: { method: string }[]) => calls.filter(({ method }) => method === name).length
    const calls = await stripeJs.allCalls()
    expect(count('mount', calls) - count('destroy', calls)).toBe(1)
    expect(await isSameDocument()).toBe(true)
    expect(stripeJs.requests).toHaveLength(1)
  })
}

test('a second tab uses the same payment, and does not fail when the first one has paid', async ({ context, openShop, page, stripeJs }) => {
  const shop = await openShop()
  await open(page, `${shop.url}/pay`)
  await expectStatus(page, 'ready')
  const second = await context.newPage()
  // What Stripe answers for a payment that is paid already
  await stripeJs.install({ confirm: { error: { type: 'invalid_request_error', code: 'payment_intent_unexpected_state', payment_intent: { id: 'pi_same', status: 'succeeded' } } } })
  await open(second, `${shop.url}/pay`)
  await expectStatus(second, 'ready')

  await click(page, 'Pay')
  await expect(result(page)).toHaveText(/succeeded$/)
  await click(second, 'Pay')
  await expect(result(second)).toHaveText('pi_same succeeded')

  const secrets = await Promise.all([stripeJs, new StripeJs(second)].map(async tab =>
    (await tab.allCalls()).filter(({ method }) => method === 'elements').map(({ args }) => (args[0] as { clientSecret: string }).clientSecret)))
  expect(secrets[0]).toHaveLength(1)
  expect(secrets[1]).toEqual(secrets[0])
  expect(shop.payments()).toHaveLength(1)
})

/** Holds back what runs between the validation of the form and the confirmation */
async function holdReserve(page: Page) {
  let release = () => {}
  const gate = new Promise<void>(done => release = done)
  await page.route('**/api/reserve', async (route) => {
    await gate
    await route.fallback()
  })
  return release
}

test.describe('a switch of the seller before the payment has started', () => {
  test.use({ expectedConsole: /NUXT_STRIPE_C007/ })

  test('charges nobody, the next click pays the new seller', async ({ openShop, page, stripeJs }) => {
  const { url } = await openShop()
  await open(page, `${url}/pay`)
  await expectStatus(page, 'ready')

  const release = await holdReserve(page)
  await Promise.all([page.waitForRequest('**/api/reserve'), click(page, 'Pay')])
  await click(page, 'Buy from acct_2')
  await expect.poll(async () => (await stripeJs.calls()).length).toBe(2)
  release()
  await expect(result(page)).toHaveText(/^bug: /)

  await expectStatus(page, 'ready')
  await click(page, 'Pay')
  await expect(result(page)).toHaveText(/^pi_\w+_acct_2 succeeded$/)
  const calls = await stripeJs.allCalls()
  expect(calls.map(({ method, account }) => `${method} ${account}`)).toEqual([
    'Stripe acct_1', 'elements acct_1', 'create acct_1', 'mount acct_1', 'submit acct_1',
    'Stripe acct_2', 'destroy acct_1',
    'elements acct_2', 'create acct_2', 'mount acct_2', 'submit acct_2', 'confirmPayment acct_2',
  ])
  })
})

test.describe('a buyer who leaves during a payment and comes back', () => {
  test.use({ expectedConsole: /NUXT_STRIPE_C007/ })

  for (const path of ['/pay', '/pay-kept']) {
    test(`does not pay without another click (${path})`, async ({ openShop, page, stripeJs }) => {
      const { url } = await openShop()
      await open(page, url + path)
      await expectStatus(page, 'ready')

      const release = await holdReserve(page)
      await Promise.all([page.waitForRequest('**/api/reserve'), click(page, 'Pay')])
      await navigate(page, '/plain')
      await navigate(page, path)
      await Promise.all([page.waitForEvent('console', message => message.text().includes('NUXT_STRIPE_C007')), release()])

      await expectStatus(page, 'ready')
      await expect(container(page)).toHaveText('Stripe.js stub: payment')
      expect((await stripeJs.allCalls()).map(({ method }) => method)).not.toContain('confirmPayment')
      await click(page, 'Pay')
      await expect(result(page)).toHaveText(/succeeded$/)
    })
  }
})

test('a page that is left while Stripe.js loads mounts nothing until it is open again', async ({ openShop, page, stripeJs }) => {
  const { url } = await openShop()
  const release = stripeJs.hold()
  await open(page, `${url}/pay`)
  await expectStatus(page, 'loading')
  await navigate(page, '/plain')
  release()
  await expect.poll(() => stripeJs.calls()).toHaveLength(1)

  await navigate(page, '/pay')
  await expectStatus(page, 'ready')
  expect((await stripeJs.allCalls()).map(({ method }) => method)).toEqual(['Stripe', 'elements', 'create', 'mount'])
})

test('a theme switch reaches the form while Stripe.js loads and afterwards, without a new element', async ({ openShop, page, stripeJs }) => {
  const { url } = await openShop()
  const release = stripeJs.hold()
  await open(page, `${url}/pay`)
  await expectStatus(page, 'loading')
  await click(page, 'Switch theme')
  release()
  await expectStatus(page, 'ready')
  await click(page, 'Switch theme')

  await expect.poll(async () => (await stripeJs.allCalls()).slice(1).map(({ method, args }) => [method, (args[0] as { appearance?: unknown }).appearance])).toEqual([
    ['elements', { theme: 'night' }],
    ['create', undefined],
    ['mount', undefined],
    ['elements.update', { theme: 'stripe' }],
  ])
})

test.describe('when Stripe.js was blocked for one seller', () => {
  test.use({ expectedConsole: /^Failed to load resource: net::ERR_FAILED$|NUXT_STRIPE_C002/ })

  test('a switch to another seller and back loads it for both', async ({ openShop, page, stripeJs }) => {
    const { url } = await openShop()
    stripeJs.block()
    await open(page, `${url}/pay`)
    await expectStatus(page, 'error NUXT_STRIPE_C002')

    stripeJs.unblock()
    for (const seller of ['acct_2', 'acct_1']) {
      await click(page, `Buy from ${seller}`)
      await expect.poll(async () => (await stripeJs.calls()).at(-1)?.options?.stripeAccount).toBe(seller)
      await expectStatus(page, 'ready')
      await click(page, 'Pay')
      await expect(result(page)).toHaveText(new RegExp(`_${seller} succeeded$`))
    }
  })
})
