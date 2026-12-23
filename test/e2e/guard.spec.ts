import { expect, test } from '@playwright/test'
import { buildApp, outputDir, readFiles, startBuild } from './utils'

const LEAK = 'sk_test_fakeLeak'

test.describe('a secret key as publishable key', () => {
  test('in the config stops the build', async () => {
    const { code, log } = await buildApp('build', 'guard-config', 'hybrid', { E2E_PUBLISHABLE_KEY: LEAK })

    expect(code).toBeGreaterThan(0)
    // Nuxt prints it without the backticks
    expect(log.replaceAll('`', '')).toContain('stripe.client.publishableKey / runtimeConfig.public.stripe.publishableKey is a secret key')
    expect(log).not.toContain(LEAK)
    expect(await readFiles(outputDir('guard-config'))).toEqual([])
  })

  // The module cannot see this one: the environment is applied when Nitro starts, here to prerender
  for (const [command, mode] of [['build', 'hybrid'], ['generate', 'static'], ['generate', 'spa']] as const) {
    test(`in the environment stops the prerendering of nuxt ${command} (${mode})`, async () => {
      const name = `guard-${command}-${mode}`
      const { code, log } = await buildApp(command, name, mode, { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: LEAK })

      expect(code).toBeGreaterThan(0)
      expect(log).toContain('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key')
      expect(log).not.toContain(LEAK)
      const files = await readFiles(outputDir(name))
      expect(files.filter(file => file.content.includes(LEAK)).map(file => file.path)).toEqual([])
    })
  }

  for (const mode of ['hybrid', 'spa'] as const) {
    test(`in the environment stops the server (${mode})`, async () => {
      const result = await startBuild(mode, { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: LEAK }).then(
        app => app.stop().then(() => 'The server started'),
        (error: Error) => error.message,
      )

      expect(result).toMatch(/^The server stopped with exit code [1-9]/)
      expect(result).toContain('NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a secret key')
      expect(result).not.toContain(LEAK)
    })
  }
})
