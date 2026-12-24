import { createPage, url } from '@nuxt/test-utils'
import { stubStripeJs } from './stripeJsStub'
import type { StripeJsStubOptions } from './stripeJsStub'

/** Opens a page of `test/fixtures/client` with the Stripe.js stub and records what the browser complains about */
export async function openPage(path: string, options?: StripeJsStubOptions) {
  const page = await createPage()
  const problems: string[] = []
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text())
  })
  page.on('pageerror', error => problems.push(String(error)))
  const requests = await stubStripeJs(page, options)
  await page.goto(url(path))

  return {
    page,
    problems,
    requests,
    text: (selector: string) => page.locator(selector).textContent(),
    waitForStatus: (status: string) => page.locator('#status', { hasText: status }).waitFor(),
  }
}
