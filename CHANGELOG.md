
## v4.0.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v4.0.0...v4.0.1)

### 🩹 Fixes

- Name the webhook route, hand the signed event to the store and let Stripe.js through script-src-elem ([78b138f](https://github.com/Shooteger/nuxt-stripe/commit/78b138f))

### ✅ Tests

- **webhook:** Pass in a folder below /private ([8c2f004](https://github.com/Shooteger/nuxt-stripe/commit/8c2f004))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v4.0.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v3.0.1...v4.0.0)

### 🚀 Enhancements

- Support Nuxt 5 and Nitro 3 (experimental) ([f62fd78](https://github.com/Shooteger/nuxt-stripe/commit/f62fd78))
- Accept the key option of @unlok-co/nuxt-stripe and v1 with a warning ([fca8522](https://github.com/Shooteger/nuxt-stripe/commit/fca8522))
- Reject a publishable key as secret key and warn about mixed test and live keys ([18b016f](https://github.com/Shooteger/nuxt-stripe/commit/18b016f))
- ⚠️  Add the types, error codes and registrations for 4.0 ([b070cb4](https://github.com/Shooteger/nuxt-stripe/commit/b070cb4))
- Add account clients, the webhook handler and the server hooks ([b9409a0](https://github.com/Shooteger/nuxt-stripe/commit/b9409a0))
- Add classifyStripeError ([3513d46](https://github.com/Shooteger/nuxt-stripe/commit/3513d46))
- ⚠️  Make useClientStripe follow the account and expose status, error and retry ([7300d14](https://github.com/Shooteger/nuxt-stripe/commit/7300d14))
- Add useStripeElements for the Payment Element ([78fe26d](https://github.com/Shooteger/nuxt-stripe/commit/78fe26d))
- Add the Connect helpers ([7cf7000](https://github.com/Shooteger/nuxt-stripe/commit/7cf7000))
- Let webhooks and Stripe.js through nuxt-security and nuxt-csurf ([d9bea80](https://github.com/Shooteger/nuxt-stripe/commit/d9bea80))
- Add test utils for webhooks, the Stripe API, Stripe.js and event stores ([ff0f569](https://github.com/Shooteger/nuxt-stripe/commit/ff0f569))
- Add the Stripe panel for Nuxt DevTools and its MCP tools ([074af1f](https://github.com/Shooteger/nuxt-stripe/commit/074af1f))
- Add retrievePaymentIntent to stubStripeJs ([dc178b8](https://github.com/Shooteger/nuxt-stripe/commit/dc178b8))
- **devtools:** Show the state of connected accounts and create onboarding links ([424e618](https://github.com/Shooteger/nuxt-stripe/commit/424e618))
- **devtools:** Start and stop the Stripe CLI, without a signing secret in the .env ([3f5940d](https://github.com/Shooteger/nuxt-stripe/commit/3f5940d))
- ⚠️  Accept only a publishable key as publishableKey ([9b67940](https://github.com/Shooteger/nuxt-stripe/commit/9b67940))
- **types:** Export StripeError, Appearance, NuxtStripeError and StripeErrorCode ([35412a2](https://github.com/Shooteger/nuxt-stripe/commit/35412a2))
- Allow newer major versions of the Stripe packages with a warning ([e634dd3](https://github.com/Shooteger/nuxt-stripe/commit/e634dd3))

### 🔥 Performance

- Do not load the Stripe SDK when the server starts ([6f8bd57](https://github.com/Shooteger/nuxt-stripe/commit/6f8bd57))
- **client:** Leave the server messages out of the browser bundle ([9345fc8](https://github.com/Shooteger/nuxt-stripe/commit/9345fc8))

### 🩹 Fixes

- Find secret keys in quotes and anywhere in the public runtime config ([eeaa49b](https://github.com/Shooteger/nuxt-stripe/commit/eeaa49b))
- Answer pages with an error when Nitro 2 gets a secret key after the start ([6ca1bc6](https://github.com/Shooteger/nuxt-stripe/commit/6ca1bc6))
- Only warn about an old env variable when the key is missing ([30a37d7](https://github.com/Shooteger/nuxt-stripe/commit/30a37d7))
- Never replace a configured key with a leftover legacy key ([294d780](https://github.com/Shooteger/nuxt-stripe/commit/294d780))
- Load Stripe.js with the options loadStripe() was called with ([8d05e64](https://github.com/Shooteger/nuxt-stripe/commit/8d05e64))
- Change stripe and isLoading only after the hydration ([4369ef1](https://github.com/Shooteger/nuxt-stripe/commit/4369ef1))
- Set stripe after a load in onMounted while Nuxt still ends the hydration ([b2458ab](https://github.com/Shooteger/nuxt-stripe/commit/b2458ab))
- Ship the DevTools panel with the package and print the module name once in warnings ([a234fe9](https://github.com/Shooteger/nuxt-stripe/commit/a234fe9))
- **webhooks:** Never accept a placeholder as signing secret ([96e29a7](https://github.com/Shooteger/nuxt-stripe/commit/96e29a7))
- **server:** Refuse a secret key with quotes around it ([0dfeb60](https://github.com/Shooteger/nuxt-stripe/commit/0dfeb60))
- **webhooks:** Limit the memory of a body that arrives in tiny chunks ([f091080](https://github.com/Shooteger/nuxt-stripe/commit/f091080))
- **server:** Explain a client that is created while the server loads ([c06ff50](https://github.com/Shooteger/nuxt-stripe/commit/c06ff50))
- **server:** Allow an IPv6 address as host ([9e6392b](https://github.com/Shooteger/nuxt-stripe/commit/9e6392b))
- Redact keys behind an escaped character ([b1d3ace](https://github.com/Shooteger/nuxt-stripe/commit/b1d3ace))
- **client:** Do not pay with an outdated form, and recover after the back button ([76c849a](https://github.com/Shooteger/nuxt-stripe/commit/76c849a))
- **security:** Do not apply `auto` next to a catch-all route ([3a15767](https://github.com/Shooteger/nuxt-stripe/commit/3a15767))
- **devtools:** Keep the text of visitors out of paths ([efad0e0](https://github.com/Shooteger/nuxt-stripe/commit/efad0e0))
- **server:** Do not keep a client that no hook has seen ([34c3b03](https://github.com/Shooteger/nuxt-stripe/commit/34c3b03))
- Redact a signing secret behind an escaped character to its end ([54d1f14](https://github.com/Shooteger/nuxt-stripe/commit/54d1f14))
- Refuse signing secrets copied from an example and keys with other text around them ([8659511](https://github.com/Shooteger/nuxt-stripe/commit/8659511))
- **devtools:** Warn about a secret key with other text around it ([e452e94](https://github.com/Shooteger/nuxt-stripe/commit/e452e94))
- **devtools:** Keep commands and errors inside a panel of 800 px ([ae5efa8](https://github.com/Shooteger/nuxt-stripe/commit/ae5efa8))
- **devtools:** Do not let the servers of one process answer each other, which stopped the dev server of Nuxt 5 ([670e3d4](https://github.com/Shooteger/nuxt-stripe/commit/670e3d4))
- **devtools:** Keep the source of an event that is sent again, and explain v2 accounts without a state ([e99f0d4](https://github.com/Shooteger/nuxt-stripe/commit/e99f0d4))
- **devtools:** End the Stripe CLI of the npm package too, and let a running command follow the webhook routes ([c66e173](https://github.com/Shooteger/nuxt-stripe/commit/c66e173))
- **devtools:** Show loaded accounts first, errors next to their account, and routes with a variable part ([a17d003](https://github.com/Shooteger/nuxt-stripe/commit/a17d003))
- Refuse a secret key with other text around it in the public config ([da697e3](https://github.com/Shooteger/nuxt-stripe/commit/da697e3))
- Check the public config again before every page is rendered ([c49e81d](https://github.com/Shooteger/nuxt-stripe/commit/c49e81d))
- ⚠️  Keep every request on the configured host and secret key ([b6cca7c](https://github.com/Shooteger/nuxt-stripe/commit/b6cca7c))
- **devtools:** Only listen for the thin events a route handles ([c97ffae](https://github.com/Shooteger/nuxt-stripe/commit/c97ffae))

### 💅 Refactors

- Use one check for account ids and one lookup of installed versions ([e10ef62](https://github.com/Shooteger/nuxt-stripe/commit/e10ef62))

### 📖 Documentation

- Describe the supported versions, key checks, CSP and the migration ([c4f85a7](https://github.com/Shooteger/nuxt-stripe/commit/c4f85a7))
- Describe the wider key checks, the hydration and the move from v3.0 ([a6c5ec1](https://github.com/Shooteger/nuxt-stripe/commit/a6c5ec1))
- Add event store recipes for Postgres, Supabase and Redis ([174c58c](https://github.com/Shooteger/nuxt-stripe/commit/174c58c))
- Turn the playground into a small shop that needs no Stripe account ([7b44da8](https://github.com/Shooteger/nuxt-stripe/commit/7b44da8))
- Rewrite the documentation for 4.0 and add files for coding agents ([c76e55c](https://github.com/Shooteger/nuxt-stripe/commit/c76e55c))
- Add what the finished module does on edge cases, and how to install the DevTools ([3405c89](https://github.com/Shooteger/nuxt-stripe/commit/3405c89))
- Complete the examples for new apps, tests and agents ([0f48a9e](https://github.com/Shooteger/nuxt-stripe/commit/0f48a9e))
- Say what the DevTools do on Nuxt 3, and correct two sentences about tests and secrets ([dbd4c4b](https://github.com/Shooteger/nuxt-stripe/commit/dbd4c4b))
- Say when the Stripe CLI of the DevTools starts again and which events arrive ([b94b4de](https://github.com/Shooteger/nuxt-stripe/commit/b94b4de))
- Say exactly which parts of the DevTools a production build leaves out ([1a0f5c0](https://github.com/Shooteger/nuxt-stripe/commit/1a0f5c0))
- Describe the move from 3.0 directly to 4.0 ([20bf311](https://github.com/Shooteger/nuxt-stripe/commit/20bf311))
- Create the payment with POST and keep the Stripe error on the server ([fadc720](https://github.com/Shooteger/nuxt-stripe/commit/fadc720))
- Shorten the payment and key notes ([bc0d5e1](https://github.com/Shooteger/nuxt-stripe/commit/bc0d5e1))
- Add subscriptions and tenant keys, and shorten the migration guide ([2c6bcd7](https://github.com/Shooteger/nuxt-stripe/commit/2c6bcd7))
- Reduce the migration guide to what has to change ([1326794](https://github.com/Shooteger/nuxt-stripe/commit/1326794))
- Shorten the README and move the first payment to its own page ([5c8172d](https://github.com/Shooteger/nuxt-stripe/commit/5c8172d))
- Write the contributing guide for contributors ([ae7e296](https://github.com/Shooteger/nuxt-stripe/commit/ae7e296))
- Rewrite the migration guide with examples instead of tables ([a8034a7](https://github.com/Shooteger/nuxt-stripe/commit/a8034a7))
- Add a security policy, issue forms and a pull request template ([bdb0ad2](https://github.com/Shooteger/nuxt-stripe/commit/bdb0ad2))
- List all features and simplify the README ([1379f06](https://github.com/Shooteger/nuxt-stripe/commit/1379f06))

### 📦 Build

- Release with one command that keeps the tag, npm and GitHub together ([8e5efe1](https://github.com/Shooteger/nuxt-stripe/commit/8e5efe1))
- Release from a temporary clone, and finish a stopped release first ([86bf560](https://github.com/Shooteger/nuxt-stripe/commit/86bf560))

### 🏡 Chore

- Add a renovate config ([591a71d](https://github.com/Shooteger/nuxt-stripe/commit/591a71d))
- **playground:** Fix the layout on phones and in dark mode ([74adbf7](https://github.com/Shooteger/nuxt-stripe/commit/74adbf7))

### ✅ Tests

- Run the packed module on every supported Nuxt and Nitro version ([db82762](https://github.com/Shooteger/nuxt-stripe/commit/db82762))
- Check every render mode in a browser ([c94a8e0](https://github.com/Shooteger/nuxt-stripe/commit/c94a8e0))
- Run the matrix on Cloudflare Workers and with a late environment ([bfe6051](https://github.com/Shooteger/nuxt-stripe/commit/bfe6051))
- Adapt the matrix to the new options and error codes ([3f10944](https://github.com/Shooteger/nuxt-stripe/commit/3f10944))
- Run the client composables in a real browser ([26f2a0d](https://github.com/Shooteger/nuxt-stripe/commit/26f2a0d))
- Cover the DevTools panel, its redaction and when it may send events ([df6d3bf](https://github.com/Shooteger/nuxt-stripe/commit/df6d3bf))
- Check the code and the error tables in the docs ([60a89af](https://github.com/Shooteger/nuxt-stripe/commit/60a89af))
- Use the real webhook handler, event store and signatures in the fixtures ([12249c2](https://github.com/Shooteger/nuxt-stripe/commit/12249c2))
- Move the browser tests of the client into the Playwright suite ([4b88a4a](https://github.com/Shooteger/nuxt-stripe/commit/4b88a4a))
- Run the matrix with the oldest Stripe packages, without Stripe.js and with a signed webhook ([36d18b6](https://github.com/Shooteger/nuxt-stripe/commit/36d18b6))
- Pay from the form to the webhook in every render mode ([58c7c9a](https://github.com/Shooteger/nuxt-stripe/commit/58c7c9a))
- **webhooks:** Cover a quoted live key ([0d8ea4f](https://github.com/Shooteger/nuxt-stripe/commit/0d8ea4f))
- Cover a new form during a payment and webhook routes in upper case ([e61e90c](https://github.com/Shooteger/nuxt-stripe/commit/e61e90c))
- **webhooks:** Cover the secret of the config while the Stripe CLI runs ([7b849c5](https://github.com/Shooteger/nuxt-stripe/commit/7b849c5))
- **devtools:** Cover the end of the Stripe CLI with a live key, and the checks around its start ([d5890e2](https://github.com/Shooteger/nuxt-stripe/commit/d5890e2))
- Skip the v2 account tests when stripe has no v2 accounts ([ba14383](https://github.com/Shooteger/nuxt-stripe/commit/ba14383))

### 🤖 CI

- Test the packed module on every supported Nuxt and Nitro version ([79ff1a8](https://github.com/Shooteger/nuxt-stripe/commit/79ff1a8))
- Add a manual release workflow with trusted publishing ([cbd5789](https://github.com/Shooteger/nuxt-stripe/commit/cbd5789))
- Run the browser tests ([87ab529](https://github.com/Shooteger/nuxt-stripe/commit/87ab529))
- Publish the tested package from a job that runs no other code ([7273c87](https://github.com/Shooteger/nuxt-stripe/commit/7273c87))
- Run the recipes on real databases, the unit tests on the oldest Stripe packages and check the docs ([1391df7](https://github.com/Shooteger/nuxt-stripe/commit/1391df7))
- Run the browser tests before a release ([076c75f](https://github.com/Shooteger/nuxt-stripe/commit/076c75f))
- Check the package with publint, and remove the unused Renovate config ([a440938](https://github.com/Shooteger/nuxt-stripe/commit/a440938))

#### ⚠️ Breaking Changes

- ⚠️  Add the types, error codes and registrations for 4.0 ([b070cb4](https://github.com/Shooteger/nuxt-stripe/commit/b070cb4))
- ⚠️  Make useClientStripe follow the account and expose status, error and retry ([7300d14](https://github.com/Shooteger/nuxt-stripe/commit/7300d14))
- ⚠️  Accept only a publishable key as publishableKey ([9b67940](https://github.com/Shooteger/nuxt-stripe/commit/9b67940))
- ⚠️  Keep every request on the configured host and secret key ([b6cca7c](https://github.com/Shooteger/nuxt-stripe/commit/b6cca7c))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v3.0.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v3.0.0...v3.0.1)

### 🩹 Fixes

- Refuse secret keys anywhere in the public stripe config ([fa8f1d2](https://github.com/Shooteger/nuxt-stripe/commit/fa8f1d2))
- Keep the useClientStripe auto-import with imports.scan disabled ([bf280fd](https://github.com/Shooteger/nuxt-stripe/commit/bf280fd))
- Return a manually set instance from loadStripe() without a configured key ([deb333d](https://github.com/Shooteger/nuxt-stripe/commit/deb333d))
- **types:** Accept events of another h3 version in useServerStripe ([b26445b](https://github.com/Shooteger/nuxt-stripe/commit/b26445b))
- Set the module version in its meta ([7a9a886](https://github.com/Shooteger/nuxt-stripe/commit/7a9a886))
- **playground:** Do not log the Stripe server instance ([6a74add](https://github.com/Shooteger/nuxt-stripe/commit/6a74add))
- Accept Slovak locales and tax ID types in the public stripe config ([d86f21b](https://github.com/Shooteger/nuxt-stripe/commit/d86f21b))

### 📖 Documentation

- Remove v2.2.1 entries from the v3.0.0 changelog ([9c9add7](https://github.com/Shooteger/nuxt-stripe/commit/9c9add7))
- Describe the wider secret key check and warn about logging the instance ([9be31d3](https://github.com/Shooteger/nuxt-stripe/commit/9be31d3))

### 📦 Build

- Make a fresh clone buildable and check types before a release ([3650fee](https://github.com/Shooteger/nuxt-stripe/commit/3650fee))

### ✅ Tests

- Use a local Stripe mock instead of the real API ([53a8230](https://github.com/Shooteger/nuxt-stripe/commit/53a8230))
- Cover the secret key check on a real server and in the browser ([eb0668e](https://github.com/Shooteger/nuxt-stripe/commit/eb0668e))

### 🤖 CI

- Run lint, tests and type checks ([2abab82](https://github.com/Shooteger/nuxt-stripe/commit/2abab82))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v3.0.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.2.1...v3.0.0)

### 🩹 Fixes

- ⚠️  Harden composables and module setup, require nuxt >=3.21 ([a44d951](https://github.com/Shooteger/nuxt-stripe/commit/a44d951))
- Close gaps found in pre-release testing ([ae5a60b](https://github.com/Shooteger/nuxt-stripe/commit/ae5a60b))
- Cap the nuxt range below 5 until nuxt 5 is stable ([7821535](https://github.com/Shooteger/nuxt-stripe/commit/7821535))

#### ⚠️ Breaking Changes

- ⚠️  Harden composables and module setup, require nuxt >=3.21 ([a44d951](https://github.com/Shooteger/nuxt-stripe/commit/a44d951))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.2.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.2.0...v2.2.1)

### 🩹 Fixes

- **types:** Export a real ServerStripe type and improve server DX ([43e251c](https://github.com/Shooteger/nuxt-stripe/commit/43e251c))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.2.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.1.0...v2.2.0)

### 📖 Documentation

- Update readme and description ([c0af205](https://github.com/Shooteger/nuxt-stripe/commit/c0af205))

### 🏡 Chore

- Add issue templates ([166c7f9](https://github.com/Shooteger/nuxt-stripe/commit/166c7f9))
- Set engines node >=18.12.0, bump vitest to 4.1.7 ([759534c](https://github.com/Shooteger/nuxt-stripe/commit/759534c))
- Migrate to pnpm, update deps to nuxt 4.5.2 / vite 8 ([accca61](https://github.com/Shooteger/nuxt-stripe/commit/accca61))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))
- MP ([@Shooteger](https://github.com/Shooteger))

## v2.1.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.0.3...v2.1.0)

### 🚀 Enhancements

- Re-export Stripe types from module entry point ([3c0997f](https://github.com/Shooteger/nuxt-stripe/commit/3c0997f))

### 🩹 Fixes

- **useClientStripe:** Named export and correct env var in warning ([e424095](https://github.com/Shooteger/nuxt-stripe/commit/e424095))

### 🏡 Chore

- Improve package.json metadata ([99c8b37](https://github.com/Shooteger/nuxt-stripe/commit/99c8b37))

### ✅ Tests

- Add payment intent endpoint to fixture and error handling test ([4e92b56](https://github.com/Shooteger/nuxt-stripe/commit/4e92b56))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.0.3

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.0.2...v2.0.3)

### 📖 Documentation

- Fix incorrect config key in client setup example ([4cb27fe](https://github.com/Shooteger/nuxt-stripe/commit/4cb27fe))

### 🏡 Chore

- Improve package.json metadata ([eb85211](https://github.com/Shooteger/nuxt-stripe/commit/eb85211))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.0.2

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.0.1...v2.0.2)

### 🩹 Fixes

- Correct env var names in README (NUXT_STRIPE_SECRET_KEY / NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) ([f9b058f](https://github.com/Shooteger/nuxt-stripe/commit/f9b058f))

### 🏡 Chore

- Bump package-lock.json to v2.0.1 ([9790449](https://github.com/Shooteger/nuxt-stripe/commit/9790449))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.0.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v2.0.0...v2.0.1)

### 📖 Documentation

- Fix docs grammar ([c3db8dc](https://github.com/Shooteger/nuxt-stripe/commit/c3db8dc))

### 🏡 Chore

- Bump package-lock.json to v2.0.0 ([933a7d3](https://github.com/Shooteger/nuxt-stripe/commit/933a7d3))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v2.0.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v1.1.1...v2.0.0)

### 🚀 Enhancements

- ⚠️  Rename key to secretKey/publishableKey, update playground and docs ([34cc31a](https://github.com/Shooteger/nuxt-stripe/commit/34cc31a))

#### ⚠️ Breaking Changes

- ⚠️  Rename key to secretKey/publishableKey, update playground and docs ([34cc31a](https://github.com/Shooteger/nuxt-stripe/commit/34cc31a))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v1.1.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v1.1.0...v1.1.1)

### 🩹 Fixes

- Correct LICENCE filename and styles in README link ([75b34fd](https://github.com/Shooteger/nuxt-stripe/commit/75b34fd))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v1.1.0

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v1.0.1...v1.1.0)

### 🚀 Enhancements

- Make @stripe/stripe-js optional peer dependency ([cf01090](https://github.com/Shooteger/nuxt-stripe/commit/cf01090))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

## v1.0.1

[compare changes](https://github.com/Shooteger/nuxt-stripe/compare/v1.0.0...v1.0.1)

### 🏡 Chore

- Initial release v1.0.0 ([3eff223](https://github.com/Shooteger/nuxt-stripe/commit/3eff223))

### ❤️ Contributors

- Maurice Putz ([@Shooteger](https://github.com/Shooteger))

