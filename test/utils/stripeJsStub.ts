/// <reference lib="dom" />
import type { Page } from 'playwright-core'

export interface StripeJsCall {
  method: string
  account: string | undefined
}

export interface StripeJsStubOptions {
  /** Outcomes of the confirmations in order, the last one repeats */
  confirm?: ({ error: object } | { status: string })[]
  /** Runs before the script is delivered. Returns false to block it */
  gate?: () => Promise<boolean> | boolean
}

// Runs in the page
function installStripe({ outcomes, version }: { outcomes: object[], version: string }) {
  const page = window as unknown as { __stripeCalls: object[], Stripe: unknown }
  const calls = page.__stripeCalls = [] as object[]
  let confirmed = 0

  page.Stripe = Object.assign((_key: string, options: { stripeAccount?: string } = {}) => {
    const account = options.stripeAccount
    const record = (method: string) => calls.push({ method, account })
    record('Stripe')

    const confirm = async () => {
      record('confirm')
      await new Promise(resolve => setTimeout(resolve, 100))
      const outcome = outcomes[Math.min(confirmed++, outcomes.length - 1)]!
      return 'error' in outcome ? outcome : { paymentIntent: outcome }
    }

    return {
      elements: ({ clientSecret }: { clientSecret: string }) => ({
        submit: async () => {
          record('submit')
          return {}
        },
        create: () => {
          const handlers: Record<string, () => void> = {}
          const frame = document.createElement('i')
          frame.textContent = `${account} ${clientSecret}`
          return {
            on: (name: string, handler: () => void) => handlers[name] = handler,
            mount: (container: HTMLElement) => {
              record('mount')
              container.append(frame)
              setTimeout(() => handlers.ready?.(), 20)
            },
            destroy: () => {
              record('destroy')
              frame.remove()
            },
          }
        },
      }),
      confirmPayment: confirm,
      confirmSetup: confirm,
    }
  }, { version })
}

/** Answers for js.stripe.com and blocks every other foreign host. Returns the URLs of the script requests */
export async function stubStripeJs(page: Page, { confirm = [{ status: 'succeeded' }], gate = () => true }: StripeJsStubOptions = {}) {
  const requests: string[] = []
  await page.route(({ hostname }) => hostname !== '127.0.0.1', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== 'js.stripe.com') return route.abort()
    requests.push(url.href)
    if (!await gate()) return route.abort()
    const [, version] = url.pathname.split('/')
    return route.fulfill({
      contentType: 'text/javascript',
      body: `(${installStripe})(${JSON.stringify({ outcomes: confirm, version })})`,
    })
  })
  return requests
}

export const stripeCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __stripeCalls?: StripeJsCall[] }).__stripeCalls ?? [])
