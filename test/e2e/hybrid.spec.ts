import { startStripeServer } from '../utils/stripeServer'
import { expect, markDocument, navigate, open, SECRET, test } from './fixtures'
import { startBuild } from './utils'

const ENV = { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fakeEnv', NUXT_STRIPE_SECRET_KEY: 'sk_test_fakeEnv' }

test.describe('route rules', () => {
  for (const { path, key = 'pk_test_fakeEnv', rendered = true } of [
    // Written during the build, so the environment of the server comes too late for it
    { path: '/prerendered', key: 'pk_test_fakeBuild' },
    { path: '/swr' },
    { path: '/isr' },
    { path: '/cached' },
    { path: '/client-only', rendered: false },
  ]) {
    test(`${path} hydrates and loads Stripe.js once`, async ({ page, request, serve, stripeJs }) => {
      const { url } = await serve('hybrid', ENV)

      const html = await (await request.get(url + path)).text()
      expect(html.includes('<p data-testid="first">empty</p>')).toBe(rendered)

      await open(page, url + path)
      await expect(page.getByTestId('first')).toHaveText(`instance 1 ${key}`)
      await expect(page.getByTestId('second')).toHaveText(`instance 1 ${key}`)
      await expect(page.getByTestId('balance')).toHaveText('balance')
      expect(await stripeJs.calls()).toHaveLength(1)
    })
  }

  test('keeps one instance while navigating between all of them', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid', ENV)

    await open(page, url)
    const isSameDocument = await markDocument(page)
    for (const path of ['/prerendered', '/swr', '/client-only', '/isr', '/cached', '/islands', '/lazy']) {
      await navigate(page, path)
      await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
    }
    await navigate(page, '/old', '/about')
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')

    expect(await isSameDocument()).toBe(true)
    expect(await stripeJs.calls()).toHaveLength(1)
    expect(stripeJs.requests).toHaveLength(1)
  })

  test('loads Stripe.js once after a redirect of the server', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid', ENV)

    await open(page, `${url}/old`)
    await expect(page).toHaveURL(`${url}/about`)
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
    expect(stripeJs.requests).toHaveLength(1)
  })

  test('a cached page is the same for every visitor and calls Stripe once', async ({ cleanup, page, request }) => {
    // Its own server, so the cache is empty and nobody else calls this Stripe
    const stripeApi = await startStripeServer()
    stripeApi.reply = () => ({ body: { object: 'balance', livemode: false } })
    cleanup(stripeApi.close)
    const app = await startBuild('hybrid', { ...ENV, NUXT_STRIPE_OPTIONS_PORT: String(stripeApi.options.port) })
    cleanup(app.stop)

    const visit = async (visitor: string) => (await request.get(`${app.url}/swr`, { headers: { cookie: `visitor=${visitor}` } })).text()
    const first = await visit('visitor-one')
    const second = await visit('visitor-two')

    expect(second).toBe(first)
    expect(first).toContain('pk_test_fakeEnv')
    for (const text of ['visitor-', '_stripe', SECRET]) expect(first).not.toContain(text)
    expect(stripeApi.requests).toMatchObject([{ method: 'GET', url: '/v1/balance', headers: { authorization: 'Bearer sk_test_fakeEnv' } }])

    // The cached HTML still hydrates
    const renderId = /data-testid="render-id">(\w+)</.exec(first)![1]!
    await open(page, `${app.url}/swr`)
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
    await expect(page.getByTestId('render-id')).toHaveText(renderId)
  })
})

test.describe('server components and lazy hydration', () => {
  for (const start of ['/islands', '/plain']) {
    test(`a client component in a server component shares the instance (from ${start})`, async ({ page, serve, stripeJs }) => {
      const { url } = await serve('hybrid', ENV)

      await open(page, url + start)
      if (start !== '/islands') await navigate(page, '/islands')

      await expect(page.getByTestId('island')).toHaveText('rendered on the server')
      await expect(page.getByTestId('in-island')).toHaveText('instance 1 pk_test_fakeEnv')
      await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
      expect(await stripeJs.calls()).toHaveLength(1)
    })
  }

  test('a lazily hydrated component loads Stripe.js when it hydrates, not before', async ({ page, serve, stripeJs }) => {
    const { url } = await serve('hybrid', ENV)

    await open(page, `${url}/lazy`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('first')).toHaveText('empty')
    expect(stripeJs.requests).toEqual([])

    await page.getByTestId('first').click()
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
  })
})

// The server renders neither an instance nor a loading state, so the refs must not change earlier
for (const { path, start } of [
  { path: '/setup', start: 'in setup' },
  { path: '/early', start: 'in a plugin that waits for it' },
]) {
  test(`a load that starts ${start} causes no hydration mismatch`, async ({ page, request, serve, stripeJs }) => {
    const { url } = await serve('hybrid', ENV)
    expect(await (await request.get(url + path)).text()).toContain('<p data-testid="first">empty</p>')

    await open(page, url + path)
    await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
    expect(await stripeJs.calls()).toHaveLength(1)
  })
}

test('stripe is set after a load in onMounted, also when a page:finish hook is slow', async ({ page, serve, stripeJs }) => {
  const { url } = await serve('hybrid', ENV)

  await open(page, `${url}/mounted`)
  await expect(page.getByTestId('mounted')).toHaveText('same instance')
  await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeEnv')
  expect(await stripeJs.calls()).toHaveLength(1)
})
