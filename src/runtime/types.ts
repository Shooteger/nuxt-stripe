import type Stripe from 'stripe'

// ServerStripe must be the `stripe` class itself (instance type *and* namespace, for
// `ServerStripe.Account`, `ServerStripe.Event`, ...). Neither works when declared in src/types.ts:
// - `export type { Stripe as ServerStripe } from 'stripe'` (≤ 2.2.0): @nuxt/module-builder drops the
//   rename in dist/types.d.mts (`export { type ServerStripe } from 'stripe'`), so it resolved to `any`
// - `export type ServerStripe = Stripe` (2.2.1): a type alias has no namespace, `ServerStripe.Account` fails (TS2702)
// This file is emitted as dist/runtime/types.d.ts and re-exported with `export *`, which the builder keeps as is.
// test/types/exports.test-d.ts and test/fixtures/basic/server/utils/typed.ts guard this.
export type { Stripe as ServerStripe }
