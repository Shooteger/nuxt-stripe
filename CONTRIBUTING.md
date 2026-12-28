# Contributing

Pull requests are welcome. I maintain this module alone, so I review and merge them myself, and it can take a few days.

- **Bug:** open an [issue](https://github.com/Shooteger/nuxt-stripe/issues), or send a pull request with the fix.
- **Security problem:** please report it privately, see [SECURITY.md](./SECURITY.md).
- **New feature or breaking change:** open an issue first, so you do no work that I cannot merge.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Run `pnpm install`, then `pnpm dev` for the playground. It needs no Stripe account.
3. Keep it to one topic. Add a test, and update the docs when the behaviour changes.
4. Run the checks:

   ```bash
   pnpm lint
   pnpm test
   pnpm test:types
   ```

5. Write the commits like `fix: …`, `feat: …` or `docs: …` ([Conventional Commits](https://www.conventionalcommits.org)).

Do not change the version or `CHANGELOG.md`, I do that with the release. Never put a real Stripe key into code, tests or issues.
