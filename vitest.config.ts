import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { defineVitestProject } from '@nuxt/test-utils/config'

export default defineConfig({
  test: {
    projects: [
      // Builds and serves the fixture app, then talks to it over HTTP
      {
        test: {
          name: 'e2e',
          include: ['test/*.test.ts'],
          environment: 'node',
        },
      },
      // Plain Node unit tests (server runtime with mocked Nitro, module setup via loadNuxt)
      {
        // Nitro replaces it. A production build is tested with a real one (test/devtools/dev.test.ts)
        define: { 'import.meta.dev': 'true' },
        test: {
          name: 'unit',
          include: ['test/{unit,recipes,devtools}/**/*.test.ts'],
          environment: 'node',
        },
      },
      // Runs the composables inside a real Nuxt app (happy-dom), only @stripe/stripe-js is mocked
      await defineVitestProject({
        test: {
          name: 'nuxt',
          include: ['test/nuxt/**/*.test.ts'],
          environment: 'nuxt',
          environmentOptions: {
            nuxt: {
              rootDir: fileURLToPath(new URL('./test/fixtures/basic', import.meta.url)),
              domEnvironment: 'happy-dom',
            },
          },
        },
      }),
      // Type-level checks against the built package (dist/types.d.mts)
      {
        test: {
          name: 'types',
          include: [],
          typecheck: {
            enabled: true,
            only: true,
            include: ['test/types/**/*.test-d.ts'],
            tsconfig: './test/tsconfig.json',
          },
        },
      },
    ],
  },
})
