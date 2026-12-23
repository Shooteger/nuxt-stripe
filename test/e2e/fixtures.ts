import { test as base, expect } from '@playwright/test'
import type { ConsoleMessage, Page } from '@playwright/test'
import { startBuild, startStatic } from './utils'
import type { Mode, RunningApp } from './utils'

export { expect }

const STRIPE_JS = 'https://js.stripe.com/**'

// Stands in for Stripe.js. Its version is the one in the URL, so @stripe/stripe-js does not warn
// about a mismatch. Everything that is created is recorded in `window.stripeCalls`.
const STUB = `
  window.stripeCalls = []
  window.Stripe = function (key, options) {
    window.stripeCalls.push({ key, options })
    return { id: window.stripeCalls.length, key, options, _registerWrapper() {} }
  }
  window.Stripe.version = new URL(document.currentScript.src).pathname.split('/')[1]
`

export const SECRET = 'sk_test_'

export class StripeJs {
  /** How often the script was requested */
  requests = 0
  private gate: Promise<unknown> = Promise.resolve()
  private blocked = false

  constructor(private page: Page) {}

  async install() {
    await this.page.context().route(STRIPE_JS, async (route) => {
      this.requests++
      if (this.blocked) return route.abort()
      await this.gate
      await route.fulfill({ contentType: 'text/javascript', body: STUB })
    })
  }

  block() {
    this.blocked = true
  }

  unblock() {
    this.blocked = false
  }

  /** Holds the script back until the returned function is called */
  hold() {
    let release = () => {}
    this.gate = new Promise<void>(done => release = done)
    return release
  }

  /** The arguments of every `Stripe()` call on the current page */
  calls(): Promise<{ key: string, options?: Record<string, unknown> }[]> {
    return this.page.evaluate(() => (window as unknown as { stripeCalls?: [] }).stripeCalls ?? [])
  }
}

interface TestFixtures {
  stripeJs: StripeJs
  /** Console messages a test expects. Every other warning or error fails it */
  expectedConsole: RegExp | undefined
  /** Runs after the page was checked: a server that stops earlier breaks its open requests */
  cleanup: (task: () => Promise<void>) => void
}

interface WorkerFixtures {
  /** Starts a build with these variables. One server per combination and worker */
  serve: (mode: Mode, env?: Record<string, string>) => Promise<RunningApp>
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  // eslint-disable-next-line no-empty-pattern
  serve: [async ({}, use) => {
    const apps = new Map<string, Promise<RunningApp>>()
    await use((mode, env = {}) => {
      const id = JSON.stringify([mode, env])
      const app = apps.get(id) ?? (mode === 'static'
        ? startStatic(mode)
        : startBuild(mode, { NUXT_STRIPE_OPTIONS_PORT: process.env.E2E_STRIPE_PORT!, ...env }))
      apps.set(id, app)
      return app
    })
    for (const app of apps.values()) await (await app).stop()
  }, { scope: 'worker' }],

  expectedConsole: [undefined, { option: true }],

  // eslint-disable-next-line no-empty-pattern
  cleanup: async ({}, use) => {
    const tasks: (() => Promise<void>)[] = []
    await use(task => tasks.push(task))
    for (const task of tasks) await task()
  },

  stripeJs: [async ({ page }, use) => {
    const stripeJs = new StripeJs(page)
    await stripeJs.install()
    await use(stripeJs)
  }, { auto: true }],

  // Watches every page: no request leaves the machine, nothing unexpected is logged (this includes
  // hydration mismatches), and no answer of the app contains the secret key
  page: async ({ page, expectedConsole, cleanup: _ }, use) => {
    const problems: string[] = []
    const answers: Promise<void>[] = []

    // Routes added later win, so this sees what the Stripe.js stub does not answer
    await page.context().route(url => url.hostname !== '127.0.0.1', (route) => {
      problems.push(`request to ${route.request().url()}`)
      return route.abort()
    })
    page.on('pageerror', error => problems.push(`uncaught ${error.stack}`))
    page.on('console', (message: ConsoleMessage) => {
      if (!['error', 'warning'].includes(message.type())) return
      if (!expectedConsole?.test(message.text())) problems.push(`${message.type()}: ${message.text()}`)
    })
    page.on('requestfinished', (request) => {
      if (new URL(request.url()).hostname !== '127.0.0.1') return
      // The browser has no body for a redirect, and drops the others on a page load
      const body = request.response().then(response => response?.text()).catch(() => undefined)
      answers.push(body.then((text) => {
        if (text?.includes(SECRET)) problems.push(`the secret key is in ${request.url()}`)
      }))
    })

    await use(page)

    await Promise.all(answers)
    expect(problems).toEqual([])
  },
})

/** Opens a page and waits until it is hydrated: a click before that would be a full page load */
export async function open(page: Page, url: string) {
  // Not until the load event, a script that is held back would delay it
  await page.goto(url, { waitUntil: 'commit' })
  await page.waitForFunction(() => (window as { useNuxtApp?: () => { isHydrating?: boolean } }).useNuxtApp?.().isHydrating === false)
}

/** Marks the document, to tell a client-side navigation from a page load */
export async function markDocument(page: Page) {
  await page.evaluate(() => Object.assign(window, { marked: true }))
  return () => page.evaluate(() => 'marked' in window)
}

/** Follows a link and waits for the page */
export async function navigate(page: Page, path: string, title = path) {
  await page.getByRole('link', { name: path, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
}
