import type { Page } from '@playwright/test'
import { expect, navigate, open, test } from './fixtures'

const DECLINED = { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' }

const status = (page: Page) => page.getByTestId('status')
const click = (page: Page, name: string) => page.getByRole('button', { name }).click()

for (const { mode, path, rendered } of [
  { mode: 'hybrid', path: '/checkout', rendered: true },
  { mode: 'hybrid', path: '/checkout-prerendered', rendered: true },
  { mode: 'hybrid', path: '/checkout-client-only', rendered: false },
  { mode: 'spa', path: '/checkout', rendered: false },
] as const) {
  test(`${path} (${mode}) mounts the Payment Element and pays`, async ({ page, request, serve, stripeJs }) => {
    const { url } = await serve(mode)
    const html = await (await request.get(url + path)).text()
    expect(/data-testid="status">\s*idle/.test(html)).toBe(rendered)

    await open(page, url + path)
    await expect(status(page)).toHaveText('ready')
    await expect(page.getByTestId('container')).toHaveText('Stripe.js stub: payment')
    await click(page, 'Pay')
    await expect(page.getByTestId('result')).toHaveText('succeeded')
    expect(stripeJs.requests).toHaveLength(1)
  })
}

test('submits in the tick of the click, before beforeConfirm, and pays once for a double click', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid')
  await open(page, `${url}/checkout`)
  await expect(status(page)).toHaveText('ready')

  const last = await page.getByRole('button', { name: 'Pay' }).evaluate((button: HTMLElement) => {
    button.click()
    button.click()
    // Nothing asynchronous has run yet
    return (window as unknown as { __stripeCalls: { method: string }[] }).__stripeCalls.at(-1)!.method
  })
  expect(last).toBe('submit')
  await expect(page.getByTestId('result')).toHaveText('succeeded')
  await expect(page.getByTestId('steps')).toHaveText('beforeConfirm after submit')
  expect((await stripeJs.allCalls()).map(({ method }) => method))
    .toEqual(['Stripe', 'elements', 'create', 'mount', 'submit', 'confirmPayment'])
})

test('shows a declined card and pays with the next attempt', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid')
  await stripeJs.install({ confirm: [{ error: DECLINED }, {}] })
  await open(page, `${url}/checkout`)
  await expect(status(page)).toHaveText('ready')

  await click(page, 'Pay')
  await expect(page.getByTestId('result')).toHaveText('customer: Your card was declined.')
  await click(page, 'Pay')
  await expect(page.getByTestId('result')).toHaveText('succeeded')
  expect((await stripeJs.allCalls()).filter(({ method }) => method === 'mount')).toHaveLength(1)
})

test.describe('when Stripe.js is blocked', () => {
  test.use({ expectedConsole: /^Failed to load resource: net::ERR_FAILED$|NUXT_STRIPE_C002/ })

  test('shows it, and retry() loads it', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')
    stripeJs.block()
    await open(page, `${url}/checkout`)
    await expect(status(page)).toHaveText('error NUXT_STRIPE_C002')

    stripeJs.unblock()
    await click(page, 'Retry')
    await expect(status(page)).toHaveText('ready')
  })
})

test('uses only the new account after a switch while Stripe.js loads', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid')
  const release = stripeJs.hold()
  await open(page, `${url}/checkout`)
  await expect(status(page)).toHaveText('loading')
  await click(page, 'Switch account')
  release()

  await expect(status(page)).toHaveText('ready')
  await click(page, 'Pay')
  await expect(page.getByTestId('result')).toHaveText('succeeded')
  const used = (await stripeJs.allCalls()).filter(({ method }) => method !== 'Stripe')
  expect(new Set(used.map(({ account }) => account))).toEqual(new Set(['acct_2']))
  expect(used[0]).toMatchObject({ method: 'elements', args: [{ clientSecret: 'pi_2_secret_x' }] })
})

test.describe('when a click on pay follows a switch at once', () => {
  test.use({ expectedConsole: /NUXT_STRIPE_C007/ })

  test('does not pay on the old account', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')
    await open(page, `${url}/checkout`)
    await expect(status(page)).toHaveText('ready')

    // Both in one task, before Vue has rendered the switch
    await page.evaluate(() => {
      const button = (text: string) => [...document.querySelectorAll('button')].find(({ textContent }) => textContent!.includes(text))!
      button('Switch').click()
      button('Pay').click()
    })
    await expect(page.getByTestId('result')).toHaveText(/^bug/)
    await expect(status(page)).toHaveText('ready')
    expect((await stripeJs.allCalls()).filter(({ method }) => !['elements', 'create'].includes(method)).map(({ method, account }) => `${method} ${account}`))
      .toEqual(['Stripe acct_1', 'mount acct_1', 'destroy acct_1', 'Stripe acct_2', 'mount acct_2'])
  })
})

test('destroys the element on a page change, and mounts it again in <KeepAlive>', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid')
  await open(page, `${url}/checkout`)
  await expect(status(page)).toHaveText('ready')
  for (const path of ['/checkout-kept', '/plain', '/checkout-kept']) {
    await navigate(page, path)
    if (path !== '/plain') await expect(status(page)).toHaveText('ready')
  }

  await expect(page.getByTestId('container')).toHaveText('Stripe.js stub: payment')
  expect((await stripeJs.allCalls()).filter(({ method }) => !['elements', 'create'].includes(method)).map(({ method }) => method))
    .toEqual(['Stripe', 'mount', 'destroy', 'mount', 'destroy', 'mount'])
  expect(stripeJs.requests).toHaveLength(1)
})
