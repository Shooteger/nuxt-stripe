import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { $fetch, setup, startServer } from '@nuxt/test-utils'
import { openPage } from './utils/clientPage'
import { stripeCalls } from './utils/stripeJsStub'

const DECLINED = { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' }

describe('client in an app with SSR, ssr: false and prerendered pages', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/client', import.meta.url)),
    browser: true,
  })

  it('renders idle on the server', async () => {
    for (const path of ['/ssr-form', '/static-form']) {
      expect(await $fetch<string>(path)).toMatch(/<p id="status">idle\s*<\/p>/)
    }
  })

  it.each(['/ssr-form', '/spa-form', '/static-form'])('%s hydrates without warnings, mounts the element and pays', async (path) => {
    const { page, problems, requests, text, waitForStatus } = await openPage(path)
    await waitForStatus('ready')
    expect(await text('#container')).toBe('acct_1 pi_1_secret_x')

    await page.click('#pay')
    await page.locator('#result', { hasText: 'succeeded' }).waitFor()
    expect(requests).toHaveLength(1)
    expect(problems).toEqual([])
  })

  it('submits in the tick of the click, before beforeConfirm, and pays once for a double click', async () => {
    const { page, text, waitForStatus } = await openPage('/ssr-form')
    await waitForStatus('ready')
    const last = await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('#pay')!
      button.click()
      button.click()
      // Nothing asynchronous has run yet
      return (window as unknown as { __stripeCalls: { method: string }[] }).__stripeCalls.at(-1)!.method
    })
    expect(last).toBe('submit')
    await page.locator('#result', { hasText: 'succeeded' }).waitFor()

    expect((await stripeCalls(page)).map(({ method }) => method)).toEqual(['Stripe', 'mount', 'submit', 'confirm'])
    expect(await text('#steps')).toBe('beforeConfirm after submit')
  })

  it('shows a declined card and pays with the next attempt', async () => {
    const { page, waitForStatus } = await openPage('/ssr-form', { confirm: [{ error: DECLINED }, { status: 'succeeded' }] })
    await waitForStatus('ready')
    await page.click('#pay')
    await page.locator('#result', { hasText: 'customer: Your card was declined.' }).waitFor()
    await page.click('#pay')
    await page.locator('#result', { hasText: 'succeeded' }).waitFor()
    expect((await stripeCalls(page)).filter(({ method }) => method === 'mount')).toHaveLength(1)
  })

  it.each(['/ssr-form', '/client-status'])('%s: a blocked script is reported, retry() loads it', async (path) => {
    let isBlocked = true
    const { page, waitForStatus } = await openPage(path, { gate: () => !isBlocked })
    await waitForStatus('error NUXT_STRIPE_C002')
    isBlocked = false
    await page.click('#retry')
    await waitForStatus('ready')
  })

  it('never uses the old account after a switch', async () => {
    let deliver!: () => void
    const isDelivered = new Promise<void>(resolve => deliver = resolve)
    const slow = await openPage('/ssr-form', { gate: () => isDelivered.then(() => true) })
    await slow.waitForStatus('loading')
    await slow.page.click('#switch')
    deliver()
    await slow.waitForStatus('ready')
    expect(await slow.text('#container')).toBe('acct_2 pi_2_secret_x')
    await slow.page.click('#pay')
    await slow.page.locator('#result', { hasText: 'succeeded' }).waitFor()
    // Both accounts were loaded, only the new one was used
    const used = (await stripeCalls(slow.page)).filter(({ method }) => method !== 'Stripe')
    expect(new Set(used.map(({ account }) => account))).toEqual(new Set(['acct_2']))

    const mounted = await openPage('/ssr-form')
    await mounted.waitForStatus('ready')
    // Both in one task, before Vue has rendered the switch
    await mounted.page.evaluate(() => {
      document.querySelector<HTMLElement>('#switch')!.click()
      document.querySelector<HTMLElement>('#pay')!.click()
    })
    await mounted.page.locator('#result', { hasText: 'bug' }).waitFor()
    await mounted.waitForStatus('ready')
    expect(await mounted.text('#container')).toBe('acct_2 pi_2_secret_x')
    expect((await stripeCalls(mounted.page)).map(({ method, account }) => `${method} ${account}`))
      .toEqual(['Stripe acct_1', 'mount acct_1', 'destroy acct_1', 'Stripe acct_2', 'mount acct_2'])
  })

  it('destroys the element on a page change, and mounts it again in <KeepAlive>', async () => {
    const { page, problems, requests, text, waitForStatus } = await openPage('/ssr-form')
    await waitForStatus('ready')
    await page.click('text=kept')
    await waitForStatus('ready')
    await page.click('text=empty')
    await page.locator('text=No Stripe here').waitFor()
    await page.click('text=kept')
    await waitForStatus('ready')

    expect(await text('#container')).toBe('acct_1 pi_1_secret_x')
    expect((await stripeCalls(page)).map(({ method }) => method))
      .toEqual(['Stripe', 'mount', 'destroy', 'mount', 'destroy', 'mount'])
    expect(requests).toHaveLength(1)
    expect(problems).toEqual([])
  })

  // Restarts the built server; keep this test last
  it('load: manual waits for loadStripe(), but useStripeElements loads by itself', async () => {
    await startServer({ env: { NUXT_PUBLIC_STRIPE_LOAD: 'manual' } })
    const { page, requests, waitForStatus } = await openPage('/client-status')
    await page.waitForLoadState('networkidle')
    expect(requests).toEqual([])
    await waitForStatus('idle')

    await page.click('text=form')
    await waitForStatus('ready')
    expect(requests).toHaveLength(1)
  })
})
