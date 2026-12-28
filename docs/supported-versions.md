# Supported versions

| Nuxt | Server | State |
| --- | --- | --- |
| 3.21 and newer | Nitro 2 | Supported. Nuxt 3 itself gets no updates since July 31, 2026 |
| 4 | Nitro 2 (default) | Supported |
| 4.7 and newer | Nitro 3 (`nitro` is installed) | Experimental |
| 5 alpha | Nitro 3 (default) | Experimental |
| 5 alpha | Nitro 2 (`nitropack` and `@nuxt/nitropack-server`) | Experimental |

Each of these is built and started in CI with the packed module, 3.21 with the oldest supported Stripe packages. Experimental means that it works today, but Nuxt 5 and Nitro 3 are prereleases and can change.

| Package | Versions |
| --- | --- |
| Node.js | 22.19 and newer |
| `stripe` | 20 and newer, tested up to 23 |
| `@stripe/stripe-js` (optional) | 9 and newer, tested up to 10 |

A newer major version of a Stripe package installs and builds, with the warning `NUXT_STRIPE_B012`: it is not tested with this module yet. Test your payments before you use it in production.

For older Stripe packages, stay on version 3 of this module.

## Which Stripe versions belong together

Each major version of the two packages is made for one release of the Stripe API: `stripe` 23 and `@stripe/stripe-js` 10 belong together, and so do `stripe` 21 or 22 and `@stripe/stripe-js` 9. Stripe recommends the same release for both.

## Nuxt 5

- `defineEventHandler` is no auto-import any more. Import it from `nuxt/server`, which exists from Nuxt 4.6 on, or from `h3`.
- Import the functions of this module from `#stripe/server`, as in the examples.
- With `nitropack`, Nuxt logs `NUXT_B8024` and `NUXT_B1040` for this module. Both are about the released versions of `@nuxt/kit`. A secret key in the public config answers pages with an error 500 there, instead of stopping the server.
