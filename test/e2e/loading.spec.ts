import { expect, markDocument, navigate, open, test } from './fixtures'
import { outputDir, readFiles } from './utils'

test.describe('while Stripe.js loads', () => {
  test('a component that unmounts does not lose or repeat the load', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')
    const release = stripeJs.hold()

    await open(page, url)
    await expect(page.getByTestId('first')).toHaveText('loading')
    await navigate(page, '/plain')
    release()
    await expect.poll(() => stripeJs.calls()).toHaveLength(1)

    await navigate(page, '/about')
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild')
    expect(await stripeJs.calls()).toHaveLength(1)
    expect(stripeJs.requests).toHaveLength(1)
  })

  test('the next page joins the load', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')
    const release = stripeJs.hold()

    await open(page, url)
    await expect(page.getByTestId('first')).toHaveText('loading')
    await navigate(page, '/client-only')
    await expect(page.getByTestId('second')).toHaveText('loading')
    release()

    await expect(page.getByTestId('second')).toHaveText('instance 1 pk_test_fakeBuild')
    expect(await stripeJs.calls()).toHaveLength(1)
    expect(stripeJs.requests).toHaveLength(1)
  })

  test('connected accounts get their own instance next to the shared one', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')

    await open(page, `${url}/accounts`)
    await expect(page.getByTestId('account')).toHaveCount(3)
    const [one, two, again] = await page.getByTestId('account').allTextContents()

    expect(one).toContain('acct_1')
    expect(two).toContain('acct_2')
    expect(again).toBe(one)
    await expect(page.getByTestId('first')).toHaveText(/^instance \d pk_test_fakeBuild$/)

    const accounts = (await stripeJs.calls()).map(call => call.options?.stripeAccount ?? 'shared')
    expect(accounts.sort()).toEqual(['acct_1', 'acct_2', 'shared'])
    expect(stripeJs.requests).toHaveLength(1)
  })
})

test('load: manual waits for loadStripe(), but useStripeElements loads by itself', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid', { NUXT_PUBLIC_STRIPE_LOAD: 'manual' })
  await open(page, url)
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('first')).toHaveText('empty')
  expect(stripeJs.requests).toEqual([])

  await navigate(page, '/checkout')
  await expect(page.getByTestId('status')).toHaveText('ready')
  expect(stripeJs.requests).toHaveLength(1)
})

test('load: global loads the script on every page, here without fraud signals', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('global')
  await open(page, `${url}/plain`)
  await expect.poll(() => stripeJs.calls()).toHaveLength(1)
  expect(stripeJs.requests).toEqual([expect.stringMatching(/\?advancedFraudSignals=false$/)])

  // It loads before the page hydrates
  await open(page, url)
  await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild')
  expect(stripeJs.requests).toHaveLength(2)
})

test.describe('when a request fails', () => {
  test.use({
    expectedConsole: /^Failed to load resource: net::ERR_FAILED$|^\[@shooteger\/nuxt-stripe\] NUXT_STRIPE_C002/,
  })

  test('a blocked Stripe.js can be loaded later without a page reload', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid')
    stripeJs.block()

    const failed = page.waitForEvent('console', message => message.text().includes('NUXT_STRIPE_C002'))
    await open(page, url)
    await failed
    await expect(page.getByTestId('first')).toHaveText('empty')
    const isSameDocument = await markDocument(page)

    stripeJs.unblock()
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild')
    await expect(page.getByTestId('second')).toHaveText('instance 1 pk_test_fakeBuild')
    expect(await isSameDocument()).toBe(true)
  })

  test('the @stripe/stripe-js chunk can be loaded later without a page reload', async ({ page, serve }) => {
    const { url } = await serve('hybrid')
    const files = await readFiles(`${outputDir('hybrid')}/public`)
    const chunks = files.filter(file => file.path.endsWith('.js') && file.content.includes('Failed to load Stripe.js'))
    expect(chunks).toHaveLength(1)
    const chunk = `**/${chunks[0]!.path.split('/').pop()}`

    const failed = page.waitForEvent('console', message => message.text().includes('NUXT_STRIPE_C002'))
    await page.route(chunk, route => route.abort())
    await open(page, url)
    await failed
    await expect(page.getByTestId('first')).toHaveText('empty')
    const isSameDocument = await markDocument(page)

    await page.unroute(chunk)
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild')
    expect(await isSameDocument()).toBe(true)
  })
})
