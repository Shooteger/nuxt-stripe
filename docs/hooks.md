# Hooks

Four Nitro hooks tell you what happens on the server. Use them to send errors to your monitoring in one place, instead of in each route.

```ts
// file: server/plugins/stripe-monitoring.ts
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('stripe:webhook:error', ({ path, outcome, code, type, account }) => {
    // Anybody can send a request with a wrong signature
    if (outcome === 'invalid') return
    console.error('Webhook failed:', path, code, type, account)
  })

  nitro.hooks.hook('stripe:request', ({ method, path, status, elapsed, requestId }) => {
    if (elapsed > 3000) console.warn('Slow request to Stripe:', method, path, status, elapsed, requestId)
  })
})
```

On Nuxt 5, use `useServerHooks()` from `nuxt/server` instead of `nitro.hooks`. The names and the payloads are the same.

| Hook | When | Payload |
| --- | --- | --- |
| `stripe:request` | After each request to Stripe, also failed and repeated ones | `method`, `path`, `status`, `requestId`, `elapsed`, `stripeAccount` |
| `stripe:webhook` | After each webhook, before Stripe gets the answer | `path`, `id`, `type`, `account`, `source`, `livemode`, `outcome`, `status`, `duration` |
| `stripe:webhook:error` | Before `stripe:webhook`, when a webhook was refused or failed | The same, with `error` and `code` |
| `stripe:client` | When a client is created | `stripe`, `stripeAccount` |

Good to know:

- `status` of a request is `0` when Stripe did not answer or the module has blocked the request.
- `path` of a webhook is the path of your route, without the query. It is also there when the signature is wrong and nothing else is known. In a route like `[tenant].post.ts` the sender chooses it.
- `outcome` is `handled`, `unhandled`, `duplicate`, `skipped`, `invalid`, `busy`, `retry` or `failed`.
- **`error` of a failed webhook is your original error. It can contain data of your customers.** Filter it before you send it to another service. The other fields contain no keys and no bodies.
- A hook that throws is logged and changes nothing in your request. Further handlers of the same hook may not run then.
- The webhook hooks are awaited. `stripe:request` is not, so slow work in it can be cut off on edge runtimes. A `stripe:client` handler has to be synchronous: the client is handed out right after it.

Do not call `stripe.on('request', …)` in a route. All requests share one client, so each call would add a listener for the whole server.
