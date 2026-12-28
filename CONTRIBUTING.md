# Contributing

```bash
pnpm install
pnpm dev          # the playground
pnpm lint
pnpm test
pnpm test:types
pnpm test:e2e     # in a browser, once before: pnpm exec playwright install chromium
pnpm test:matrix  # the packed module on every supported Nuxt version
```

## Release

To release, run `pnpm release` on `main`. It runs all checks, sets the version, writes the changelog, pushes the commit and the tag, publishes to npm and makes the release on GitHub. In the end it compares the three.

- You need `pnpm login` and `gh auth login` once.
- The version comes from the commits. Name one to choose it: `pnpm release 4.0.0`.
- `pnpm release --dry-run` shows the version and the changelog, and changes nothing.
- It works in a temporary clone, so you can go on working. Before the push a failure leaves nothing behind. After the push run `pnpm release` again, it finishes the same version.

For a package with provenance, run `pnpm release:prepare`, then the workflow "Release" on GitHub with the new tag, and then `pnpm release`, which only adds the release on GitHub.
