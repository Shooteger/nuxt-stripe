# Security

## `nuxt-security` and `nuxt-csurf`

Both modules can block Stripe: the CSRF check and the rate limit stop webhooks, and the Content Security Policy stops the payment form. If you use one of them, one option changes their settings for you:

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['nuxt-security', 'nuxt-csurf', '@shooteger/nuxt-stripe'],
  stripe: {
    security: 'auto',
  },
})
```

What it does:

- For each route that exports `defineStripeWebhook()`: no CSRF check, no rate limit, and no check for scripts in the body. The signature of Stripe protects the route instead. The size limit stays.
- In the Content Security Policy: it adds the addresses of Stripe to the directives that limit something. When neither `frame-src` nor `default-src` is set, nothing blocks Stripe there, and nothing is added.
- No other route changes, and a rule of your own always wins.

Without the option, the module changes nothing and prints what you have to add. `security: false` turns off this hint.

`'auto'` leaves a webhook route alone when its rules would also apply to another route, for example for `server/api/stripe/[tenant].post.ts`. The same is true for a webhook next to a catch-all route such as `[...slug].ts`: Nuxt applies the rules of `/api/webhook` to `/api/Webhook` too, and the catch-all route answers that one. Move the webhook to a path that no other route matches, for example `server/routes/stripe-webhook.post.ts`. The terminal shows the reason and the rule to copy.

`security: false` in a route rule has no effect, `nuxt-security` ignores it. Turn off the single checks as below.

When you wrap `defineStripeWebhook()` in a function of your own, the module does not find the route. Add the rules yourself:

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ['nuxt-security', 'nuxt-csurf', '@shooteger/nuxt-stripe'],
  routeRules: {
    '/api/webhooks/stripe': {
      csurf: false,
      security: { rateLimiter: false, xssValidator: false },
    },
  },
})
```

## Content Security Policy

These are the addresses that Stripe.js, Checkout and the Payment Element need:

| Directive | Add |
| --- | --- |
| `script-src` | `https://js.stripe.com`, `https://*.js.stripe.com` |
| `frame-src` | `https://js.stripe.com`, `https://*.js.stripe.com`, `https://hooks.stripe.com` |
| `connect-src` | `https://api.stripe.com` |
| `img-src` | `https://*.stripe.com` |

When your policy has no `frame-src` or `connect-src` yet, the browser uses `default-src`. A new directive replaces it, so copy the values of `default-src` into it as well. `'auto'` does this for you. Other Stripe products need more, see the [list of Stripe](https://docs.stripe.com/security/guide#content-security-policy).

Two more headers can be in the way. The module never changes them:

- `Cross-Origin-Embedder-Policy`: the default `credentialless` of `nuxt-security` can block the frames of Stripe. If the form stays empty, set `crossOriginEmbedderPolicy` to `'unsafe-none'`. A line in the terminal reminds you.
- `Cross-Origin-Opener-Policy`: [Connect components](./connect.md#embedded-components) open a window and need `unsafe-none`. `nuxt-security` sets `same-origin`, so set `crossOriginOpenerPolicy` to `'unsafe-none'` for their page.

## Rules for your own code

- Take amounts, prices and account ids from your server, never from the request.
- Pick the parameters of a Stripe call by name, and never pass the query or the body as a whole.
- Create payments with `POST`.
- Compare the account, the amount and the currency in the webhook before you fulfil an order. [Why?](./webhooks.md#check-before-you-fulfil)
- Send `classifyStripeError(error).message` to the browser, not `error.message`. A Stripe error can contain the client secret and the e-mail address of the buyer.
- Do not log a Stripe error as a whole, for the same reason. Log `error.message` and `error.requestId`.
