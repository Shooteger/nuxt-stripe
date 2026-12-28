import { createHmac } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test as base } from '@playwright/test'
import { installFakeCli, isRunning } from '../utils/stripeCli'
import { startStripeServer } from '../utils/stripeServer'
import { startDev, tmpDir } from './utils'

// The real panel in a real dev server, with a fake Stripe CLI and a local server in the place of Stripe

const KEY = 'sk_test_abcdefghijklmnopqrstuvwx'
// The one of the fake CLI. It is not in the config of the app
const CLI_SECRET = `whsec_${createHmac('sha256', 'cli').update(KEY).digest('hex')}`

const CONFIG = `export default defineNuxtConfig({
  modules: [${JSON.stringify(fileURLToPath(new URL('../../dist/module.mjs', import.meta.url)))}],
  compatibilityDate: '2026-12-01',
  telemetry: false,
  // Has to be here: Nuxt ignores a variable for an option that is not in the config. Port 1 answers
  // nobody, so without the variable a request fails and never leaves the machine
  stripe: { server: { options: { host: '127.0.0.1', port: 1, protocol: 'http', maxNetworkRetries: 0 } } },
})
`
const ROUTE = `import { defineStripeWebhook } from '#stripe/server'

export default defineStripeWebhook({
  secrets: ['platform', 'connect'],
  on: { 'invoice.paid': () => {} },
})
`

const test = base.extend<{ panel: Awaited<ReturnType<typeof startDev>> & { dir: string, cli: ReturnType<typeof installFakeCli>, api: Awaited<ReturnType<typeof startStripeServer>>, send: () => Promise<number> } }>({
  panel: async ({ page }, use, { testId }) => {
    const dir = join(tmpDir, `devtools-${testId}`)
    await mkdir(join(dir, 'server/api'), { recursive: true })
    await writeFile(join(dir, 'nuxt.config.ts'), CONFIG)
    await writeFile(join(dir, 'app.vue'), '<template><p>Shop</p></template>\n')
    await writeFile(join(dir, 'server/api/webhook.post.ts'), ROUTE)

    const cli = installFakeCli()
    const api = await startStripeServer()
    const app = await startDev(dir, {
      PATH: cli.path,
      NUXT_STRIPE_SECRET_KEY: KEY,
      NUXT_STRIPE_OPTIONS_PORT: String(api.options.port),
    })

    /** Sends an event as the Stripe CLI signs it */
    async function send() {
      const created = Math.floor(Date.now() / 1000)
      const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'invoice.paid', created, livemode: false, data: { object: {} } })
      const signature = createHmac('sha256', CLI_SECRET).update(`${created}.${body}`).digest('hex')
      return (await fetch(`${app.url}/api/webhook`, { method: 'POST', body, headers: { 'stripe-signature': `t=${created},v1=${signature}` } })).status
    }

    // The DevTools ask for the icons of their own menu
    await page.context().route(url => url.hostname !== '127.0.0.1', route => route.abort())
    await page.goto(`${app.url}/__devtools/`)
    const code = () => /with code\s+(\d{6})/.exec(app.log())?.[1]
    await expect.poll(code, { timeout: 30_000 }).toBeDefined()
    await page.keyboard.type(code()!)
    // The first page opens by itself, a click before that would be lost
    await page.frameLocator('iframe').getByText('Nuxt DevTools').first().waitFor({ timeout: 30_000 })
    await page.getByTitle('Stripe').or(page.getByLabel('Stripe')).first().click({ timeout: 30_000 })

    await use({ ...app, dir, cli, api, send })
    await app.stop()
    await api.close()
    cli.remove()
  },
})

test.describe.configure({ timeout: 90_000 })

test('a click on Start makes the app accept the events of the Stripe CLI, until Stop', async ({ page, panel }) => {
  expect(await panel.send()).toBe(500)

  await page.getByRole('tab', { name: 'Stripe CLI' }).click()
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await expect.poll(panel.send).toBe(200)

  const { args, env, pid } = panel.cli.calls()[0]!
  expect(args).toEqual(['listen', '--events', 'invoice.paid', '--forward-to', `${panel.url.replace('127.0.0.1', 'localhost')}/api/webhook`])
  expect(env.STRIPE_API_KEY).toBe(KEY)
  expect(Object.keys(env).filter(name => name.startsWith('NUXT_'))).toEqual([])

  await page.getByRole('button', { name: 'Create event' }).click()
  await page.getByRole('tab', { name: 'Webhooks' }).click()
  await expect(page.getByText('200 handled')).toHaveCount(2)

  // The worker of the server starts again after a change of its code
  await writeFile(join(panel.dir, 'server/api/new.ts'), 'export default defineEventHandler(() => \'new\')\n')
  // Until then, the old one answers
  await expect.poll(async () => (await fetch(`${panel.url}/api/new`)).text()).toBe('new')
  await expect.poll(panel.send).toBe(200)
  const listens = () => panel.cli.calls().filter(({ args }) => args[0] === 'listen')
  expect(listens()).toHaveLength(1)

  // The command has to follow the handlers
  await writeFile(join(panel.dir, 'server/api/webhook.post.ts'), ROUTE.replace('on: {', 'on: { \'charge.failed\': () => {},'))
  await expect.poll(() => listens().at(-1)!.args[2]).toBe('charge.failed,invoice.paid')
  await expect.poll(() => isRunning(pid)).toBe(false)
  await expect.poll(panel.send).toBe(200)

  await page.getByRole('tab', { name: 'Stripe CLI' }).click()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible()
  await expect.poll(panel.send).toBe(500)
  await expect.poll(() => isRunning(listens().at(-1)!.pid)).toBe(false)

  expect(await page.content()).not.toContain(CLI_SECRET)
  expect(panel.log()).not.toContain(CLI_SECRET)
  expect(panel.log()).not.toContain(KEY)
})

for (const how of ['SIGINT', 'SIGTERM', 'a new nuxt.config.ts'] as const) {
  test(`the Stripe CLI ends with ${how}`, async ({ page, panel }) => {
    await page.getByRole('tab', { name: 'Stripe CLI' }).click()
    await page.getByRole('button', { name: 'Start' }).click()
    await expect.poll(panel.send).toBe(200)
    const { pid } = panel.cli.calls()[0]!
    expect(isRunning(pid)).toBe(true)

    if (how === 'a new nuxt.config.ts') {
      await writeFile(join(panel.dir, 'nuxt.config.ts'), CONFIG.replace('telemetry: false,', 'telemetry: false,\n  runtimeConfig: { changed: true },'))
      await expect.poll(() => isRunning(pid), { timeout: 30_000 }).toBe(false)
      await expect.poll(() => panel.send().catch(() => 0), { timeout: 30_000 }).toBe(500)
    }
    else {
      await panel.end(how)
      await expect.poll(() => isRunning(pid)).toBe(false)
    }
    expect(panel.cli.calls()).toHaveLength(1)
  })
}

test('the tab Connect loads accounts after a click, and opens an onboarding link once', async ({ page, panel }) => {
  const account = { id: 'acct_1', object: 'account', email: 'jane@example.com', charges_enabled: false, payouts_enabled: false, capabilities: {}, requirements: { past_due: [], currently_due: ['external_account'] } }
  const link = `${panel.url}/?onboarding=secret`
  panel.api.reply = ({ url }) => ({ body: url === '/v1/account_links' ? { object: 'account_link', url: link, expires_at: Math.floor(Date.now() / 1000) + 300 } : { object: 'list', data: [account] } })

  await page.getByRole('tab', { name: 'Connect' }).click()
  await expect(page.getByText('No connected accounts yet')).toBeVisible()
  expect(panel.api.requests).toEqual([])

  await page.getByRole('button', { name: 'Load accounts' }).click()
  await expect(page.getByText('restricted')).toBeVisible()
  await expect(page.getByText('external_account')).toBeVisible()
  await page.getByRole('button', { name: 'Create onboarding link' }).click()
  const open = page.getByRole('link', { name: 'Open the onboarding' })
  expect(await open.getAttribute('href')).toMatch(/^\/__nuxt-stripe\/onboarding\/[\w-]{36}$/)

  const [popup] = await Promise.all([page.waitForEvent('popup'), open.click()])
  await popup.waitForURL(link)
  await expect(open).toBeHidden()
  await expect(page.getByRole('button', { name: 'Create onboarding link' })).toBeVisible()
  expect(panel.log()).not.toMatch(/onboarding=secret|jane/)
})
