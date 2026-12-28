# Security

Found a security problem? Please do not open a public issue. Tell me privately:

- on GitHub: [Report a vulnerability](https://github.com/Shooteger/nuxt-stripe/security/advisories/new)
- or by mail: contact (at) mporg (dot) at

## What to write

- What an attacker could do
- How to reproduce it, best with a small example
- Your versions of this module, Nuxt and `stripe`

Never send a real Stripe key, use a made-up one.

## What happens then

I check it and answer you. If it is a real problem, I fix it, publish a new version and then write a public advisory. If you want, I name you there. Please keep it private until the new version is out.

Fixes go into the newest major version. Older versions only get one if the problem is serious.

## What belongs here

Problems in this module, for example:

- A secret key reaches the browser or a log
- A webhook with a wrong signature is accepted
- A request runs on the wrong Stripe account

For problems in Stripe itself or in the `stripe` package, [contact Stripe](https://stripe.com/docs/security/stripe).

## Your key is public?

Do not wait for an answer. [Create a new key](https://dashboard.stripe.com/apikeys) in the Stripe Dashboard and turn off the old one.
