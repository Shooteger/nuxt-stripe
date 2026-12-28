export interface StubConfirmResult {
  error?: object
  /** Default: `succeeded` */
  status?: string
}

/** The part of a Playwright page that is used here */
export interface StubPage {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  route(url: string | RegExp, handler: (route: any) => unknown): Promise<unknown>
}

export interface StubStripeJsOptions {
  /** Blocks the script, like an ad blocker */
  fail?: boolean
  /** The element reports this error with `loaderror` */
  loadError?: object
  /** An array is used in order, the last one repeats */
  confirm?: StubConfirmResult | StubConfirmResult[]
}

// Text instead of a function: build tools of the test project could add helpers to a function that
// do not exist in the page
const SCRIPT = `
  const outcomes = [config.confirm].flat()
  const secrets = new WeakMap()
  const calls = window.__stripeCalls = []
  let confirmed = 0

  window.Stripe = function (key, options = {}) {
    const record = (method, ...args) =>
      calls.push({ method, args: JSON.parse(JSON.stringify(args)), account: options.stripeAccount })

    async function confirm(method, type, { elements, ...params }) {
      record(method, params)
      const secret = params.clientSecret ?? secrets.get(elements)
      const { error, status = 'succeeded' } = outcomes[Math.min(confirmed++, outcomes.length - 1)]
      if (error) return { error }

      const intent = { id: secret.split('_secret_')[0], object: type, client_secret: secret, status }
      if (params.redirect === 'if_required') return { [type === 'payment_intent' ? 'paymentIntent' : 'setupIntent']: intent }

      const url = new URL(params.confirmParams.return_url)
      url.searchParams.set(type, intent.id)
      url.searchParams.set(type + '_client_secret', secret)
      url.searchParams.set('redirect_status', 'succeeded')
      location.assign(url)
      return new Promise(() => {})
    }

    function createElement(type) {
      const listeners = []
      let node
      const emit = (name, event) => {
        for (const listener of listeners.filter(l => l.name === name)) listener.handler({ elementType: type, ...event })
      }
      const remove = () => {
        node?.remove()
        node = undefined
      }
      const element = {
        on(name, handler) {
          listeners.push({ name, handler })
          return element
        },
        once(name, handler) {
          return element.on(name, function once(event) {
            element.off(name, once)
            handler(event)
          })
        },
        off(name, handler) {
          for (const listener of listeners.filter(l => l.name === name && (!handler || l.handler === handler)))
            listeners.splice(listeners.indexOf(listener), 1)
          return element
        },
        mount(target) {
          const container = typeof target === 'string' ? document.querySelector(target) : target
          if (!container) throw new Error('The selector you specified (' + target + ') applies to no DOM elements that are currently on the page.')
          record('mount', type)
          remove()
          const mounted = node = document.createElement('div')
          node.textContent = 'Stripe.js stub: ' + type
          container.append(node)
          setTimeout(() => {
            if (node !== mounted) return
            if (config.loadError) emit('loaderror', { error: config.loadError })
            else emit('ready')
          })
        },
        update(options) {
          record('update', options)
        },
        unmount() {
          record('unmount', type)
          remove()
        },
        destroy() {
          record('destroy', type)
          remove()
        },
      }
      return element
    }

    record('Stripe', key, options)
    return {
      elements(options = {}) {
        record('elements', options)
        const elements = {
          create(type, options) {
            record('create', type, options)
            return createElement(type)
          },
          update(options) {
            record('elements.update', options)
          },
          async submit() {
            record('submit')
            return {}
          },
        }
        secrets.set(elements, options.clientSecret)
        return elements
      },
      confirmPayment: params => confirm('confirmPayment', 'payment_intent', params),
      confirmSetup: params => confirm('confirmSetup', 'setup_intent', params),
      async retrievePaymentIntent(secret) {
        record('retrievePaymentIntent', secret)
        return { paymentIntent: { id: secret.split('_secret_')[0], object: 'payment_intent', client_secret: secret, status: 'succeeded' } }
      },
    }
  }
  window.Stripe.version = config.version
`

/**
 * Replaces Stripe.js in a Playwright page. The page keeps the calls in `window.__stripeCalls`, as
 * `{ method, args, account }`. Without `redirect: 'if_required'` a confirmation that succeeds goes to
 * `return_url`, as with Stripe.
 */
export async function stubStripeJs(page: StubPage, options: StubStripeJsOptions = {}): Promise<void> {
  const { fail, loadError, confirm = {} } = options
  await page.route('https://js.stripe.com/**', (route) => {
    if (fail) return route.abort()

    // `https://js.stripe.com/<version>/stripe.js`. @stripe/stripe-js warns when the version is another one
    const version = new URL(route.request().url()).pathname.split('/')[1]
    return route.fulfill({
      contentType: 'text/javascript',
      body: `{\n  const config = ${JSON.stringify({ version, loadError, confirm })}\n${SCRIPT}}\n`,
    })
  })
}
