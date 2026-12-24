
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

