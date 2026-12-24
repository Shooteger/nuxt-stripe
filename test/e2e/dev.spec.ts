import { cp, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, markDocument, open, test } from './fixtures'
import { appDir, startDev, tmpDir } from './utils'

test('nuxt dev loads Stripe.js without a page reload and keeps the instance over a hot update', async ({ cleanup, page, stripeJs }) => {
  test.setTimeout(90_000)
  // A copy, because the test changes a component. Without what the builds leave in the folder
  const dir = join(tmpDir, 'dev')
  await cp(appDir, dir, { recursive: true, filter: source => !/\/(?:dist|node_modules)$/.test(source) })
  const app = await startDev(dir, {
    E2E_MODULE: fileURLToPath(new URL('../../dist/module.mjs', import.meta.url)),
    NUXT_STRIPE_OPTIONS_PORT: process.env.E2E_STRIPE_PORT!,
  })
  cleanup(app.stop)

  await open(page, app.url)
  const isSameDocument = await markDocument(page)
  await expect(page.getByTestId('first')).toHaveText('instance 1 pk_test_fakeBuild', { timeout: 30_000 })

  const component = join(dir, 'components/StripeStatus.vue')
  await writeFile(component, (await readFile(component, 'utf8')).replace('\'instance\'', '\'updated\''))
  await expect(page.getByTestId('first')).toHaveText('updated 1 pk_test_fakeBuild', { timeout: 15_000 })
  await expect(page.getByTestId('second')).toHaveText('updated 1 pk_test_fakeBuild')

  expect(await isSameDocument()).toBe(true)
  expect(await stripeJs.calls()).toHaveLength(1)
  expect(stripeJs.requests).toHaveLength(1)
})
