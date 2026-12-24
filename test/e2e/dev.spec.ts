import { cp, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, markDocument, navigate, open, test } from './fixtures'
import { appDir, startDev, tmpDir } from './utils'

test('nuxt dev loads Stripe.js without a page reload and keeps the instance and the form over hot updates', async ({ cleanup, page, stripeJs }) => {
  test.setTimeout(90_000)
  // A copy, because the test changes a component. Without what the builds leave in the folder
  const dir = join(tmpDir, 'dev')
  await cp(appDir, dir, { recursive: true, filter: source => !/\/(?:dist|node_modules)$/.test(source) })
  const app = await startDev(dir, {
    E2E_DIST: fileURLToPath(new URL('../../dist', import.meta.url)),
    NUXT_STRIPE_OPTIONS_PORT: process.env.E2E_STRIPE_PORT!,
  })
  cleanup(app.stop)

  await open(page, app.url)
  const isSameDocument = await markDocument(page)
  await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild', { timeout: 30_000 })

  const edit = async (file: string, from: string, to: string) => {
    const code = await readFile(join(dir, file), 'utf8')
    expect(code).toContain(from)
    await writeFile(join(dir, file), code.replace(from, to))
  }
  await edit('components/StripeStatus.vue', '\'instance\'', '\'updated\'')
  await expect(page.getByTestId('first')).toHaveText('updated 1 pk_test_fakeBuild', { timeout: 15_000 })
  await expect(page.getByTestId('second')).toHaveText('updated 1 pk_test_fakeBuild')

  expect(await stripeJs.calls()).toHaveLength(1)

  const mounts = async () => (await stripeJs.allCalls()).map(({ method }) => method).filter(method => /mount|destroy/.test(method))
  await navigate(page, '/checkout')
  await expect(page.getByTestId('status')).toHaveText('ready')
  // A change of the template keeps the element, with what the buyer has typed
  await edit('views/CheckoutPage.vue', 'Retry', 'Try again')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 15_000 })
  expect(await mounts()).toEqual(['mount'])
  // A change of the script creates the component again
  await edit('views/CheckoutPage.vue', '\'acct_1\'', '\'acct_3\'')
  await expect.poll(mounts, { timeout: 15_000 }).toEqual(['mount', 'destroy', 'mount'])
  await expect(page.getByTestId('status')).toHaveText('ready')
  await expect(page.getByTestId('container')).toHaveText('Stripe.js stub: payment')

  expect(await isSameDocument()).toBe(true)
  expect(stripeJs.requests).toHaveLength(1)
})
