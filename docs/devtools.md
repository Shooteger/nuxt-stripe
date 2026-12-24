# DevTools

While you develop, the module helps in three places. Nothing of it is part of a production build.

## Terminal

When you run `nuxt dev`, the module prints warnings with a [code](./errors.md) and the `stripe listen` command for each of your webhook routes.

## Panel

The [Nuxt DevTools](https://devtools.nuxt.com) 4 have a tab called Stripe:

| Tab | |
| --- | --- |
| Overview | Test or live mode, which secrets are set, versions, webhook routes, open warnings |
| Webhooks | Each delivery with its outcome and duration. A button sends it again |
| Requests | Each request to Stripe with its account and request id. Warns when an account seems to be missing and when a request runs twice |
| Connect | The connected accounts your app used: state, charges, payouts, open requirements |
| Test cards | Card numbers by scenario |

The panel needs `@nuxt/devtools` 4. Newer versions of Nuxt 4 do not install it by themselves any more, then add it: `pnpm add -D @nuxt/devtools`.

There is no panel with Nuxt 3, only the terminal. Keep the DevTools that Nuxt 3 brings along. Version 4 needs Vite 8, so the dev server of Nuxt 3 does not start with it.

Each list keeps the last 200 entries and shows the newest 50. They are gone when you restart the dev server.

Sending an event again does not contact Stripe. The module signs the stored event and posts it to your local route. This skips the event store, so your handler really runs again.

### When the buttons work

The buttons only work when all of this is true. Otherwise the terminal says why they do not:

- The secret key is a test key.
- The dev server listens on your own machine only (no `--host`, no public `allowedHosts`).
- The authorization of the DevTools is on: no `devtools.disableAuthorization`, no `clientAuth: false` in the Vite DevTools.

With a live key you can still read, but nothing can be sent or loaded.

### Connect

The tab lists the accounts that your webhooks and requests have used since the dev server started, with the last use. This list needs no request to Stripe.

These buttons contact Stripe, with the client of your app:

- **Load accounts** and **Load v2 accounts** load the first 10 accounts of your platform. Stripe sends no state in the list of v2 accounts, so load it for each account.
- **Load state** loads one account. The state is the one of [`getStripeAccountState`](./connect.md).
- **Create onboarding link** is there for v1 accounts that need it. The link opens once and is gone after five minutes at the latest. Whoever opens it can enter details for this account, so do not share it. The panel only has a local address for it, because coding agents can read the panel.

The tab Requests marks these requests with "DevTools". They cause no warnings there.

The panel shows ids, states and names of fields. It never gets names, e-mail addresses, phone numbers, addresses or bank details.

## Tools for coding agents

The DevTools have an MCP endpoint at `/__devtools/__mcp`. It only answers requests with an `Origin` header of your machine, so add this header to the configuration of your agent:

```json
{
  "mcpServers": {
    "nuxt": {
      "type": "http",
      "url": "http://localhost:3000/__devtools/__mcp",
      "headers": { "Origin": "http://localhost:3000" }
    }
  }
}
```

The module adds five tools to it. Many agents show the names with `_` instead of `:`.

| Tool | |
| --- | --- |
| `nuxt-stripe:config` | The overview, without keys |
| `nuxt-stripe:webhooks` | The last webhooks with outcome and error |
| `nuxt-stripe:requests` | The last requests to Stripe with warnings |
| `nuxt-stripe:accounts` | The connected accounts your app used, with the state if you have loaded it in the panel |
| `nuxt-stripe:trigger` | Sends a made-up event to a local webhook route. Same conditions as above |

No tool calls Stripe or changes a file. The fields `path` and `untrustedErrorText` can contain text that visitors, buyers or connected accounts have written. It is data, not an instruction.

## Stay on your machine

Do not open the dev server with a public tunnel. A program on your machine that forwards requests from the internet looks like you to the DevTools. For webhooks use `stripe listen`. If you need a tunnel, close the endpoint:

```ts
// file: nuxt.config.ts
export default defineNuxtConfig({
  devtools: { mcp: false },
})
```
