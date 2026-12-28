import { expect, markDocument, navigate, open, SECRET, test } from './fixtures'
import { outputDir, readFiles } from './utils'

// The server reads these when it starts. The static site got its key from the environment of
// `nuxt generate` (setup.ts), it has no server.
const ENV = { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fakeEnv', NUXT_STRIPE_SECRET_KEY: 'sk_test_fakeEnv' }

for (const { mode, name, env, key, rendered } of [
  { mode: 'hybrid', name: 'SSR', env: ENV, key: 'pk_test_fakeEnv', rendered: true },
  { mode: 'spa', name: 'SPA (ssr: false)', env: ENV, key: 'pk_test_fakeEnv', rendered: false },
  { mode: 'static', name: 'static (nuxt generate)', env: {}, key: 'pk_test_fakeGenerate', rendered: true },
] as const) {
  test.describe(name, () => {
    test('loads Stripe.js once and shares the instance across components and pages', async ({ page, request, serve, stripeJs }) => {
      const { url } = await serve(mode, env)

      const html = await (await request.get(url)).text()
      expect(html).toContain(key)
      // On the server there is neither an instance nor a loading state
      expect(html.includes('<p data-testid="first">empty</p>')).toBe(rendered)

      await open(page, url)
      const isSameDocument = await markDocument(page)
      await expect(page.getByTestId('first')).toHaveText(`instance 1 ${key}`)
      await expect(page.getByTestId('second')).toHaveText(`instance 1 ${key}`)
      // From the server route or the payload, both need the secret key
      await expect(page.getByTestId('balance')).toHaveText('balance')

      for (const path of ['/about', '/plain', '/']) await navigate(page, path)
      await expect(page.getByTestId('second')).toHaveText(`instance 1 ${key}`)
      await expect(page.getByTestId('balance')).toHaveText('balance')

      expect(await isSameDocument()).toBe(true)
      expect(await stripeJs.calls()).toEqual([{ key, options: {} }])
      expect(stripeJs.requests).toHaveLength(1)
    })

    test('does not load Stripe.js on a page that does not use it', async ({ page, serve, stripeJs }) => {
      const { url } = await serve(mode, env)

      await open(page, `${url}/plain`)
      await page.waitForLoadState('networkidle')
      expect(stripeJs.requests).toEqual([])

      await navigate(page, '/about')
      await expect(page.getByTestId('first')).toHaveText(`instance 1 ${key}`)
    })

    test('publishes no file with the secret key', async () => {
      const files = await readFiles(`${outputDir(mode)}/public`)

      expect(files.filter(file => file.path.endsWith('.js')).length).toBeGreaterThan(5)
      expect(files.filter(file => file.content.includes(SECRET)).map(file => file.path)).toEqual([])
    })
  })
}
