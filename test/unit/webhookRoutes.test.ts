import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadNuxt } from '@nuxt/kit'
import type { NuxtConfig } from '@nuxt/schema'
import { findWebhookRoutes, matchesRoute } from '../../src/webhook-routes'

const WEBHOOK = 'export default defineStripeWebhook({ on: {} })'
const OTHER = 'export default defineEventHandler(() => {})'

let rootDir: string | undefined

afterEach(async () => {
  if (rootDir) await rm(rootDir, { recursive: true })
  rootDir = undefined
})

// `files`: path in the project and its content
async function routesOf(files: Record<string, string>, overrides: NuxtConfig = {}) {
  rootDir = await mkdtemp(fileURLToPath(new URL('../fixtures/tmp-', import.meta.url)))
  for (const [file, content] of Object.entries({ 'package.json': '{}', ...files })) {
    await mkdir(dirname(join(rootDir, file)), { recursive: true })
    await writeFile(join(rootDir, file), content)
  }
  const nuxt = await loadNuxt({ cwd: rootDir, dev: false, ready: true, overrides })
  try {
    const routes = await findWebhookRoutes(nuxt)
    return routes.map(({ file, ...route }) => ({ ...route, file: file.slice(rootDir!.length + 1) }))
  }
  finally {
    await nuxt.close()
  }
}

describe('findWebhookRoutes', () => {
  it('reads the route and the method from the file name like Nitro', async () => {
    const routes = await routesOf({
      'server/api/stripe/webhook.post.ts': WEBHOOK,
      'server/api/(payments)/hooks/index.ts': WEBHOOK,
      'server/routes/stripe.js': WEBHOOK,
      'server/api/only-in-dev.post.dev.ts': WEBHOOK,
      'server/utils/webhook.ts': WEBHOOK,
    })

    expect(routes).toEqual(expect.arrayContaining([
      { route: '/api/stripe/webhook', method: 'post', exact: true, isolated: true, file: 'server/api/stripe/webhook.post.ts' },
      { route: '/api/hooks', method: undefined, exact: true, isolated: true, file: 'server/api/(payments)/hooks/index.ts' },
      { route: '/stripe', method: undefined, exact: true, isolated: true, file: 'server/routes/stripe.js' },
    ]))
    expect(routes).toHaveLength(3)
  })

  it('only finds a direct call as default export', async () => {
    const routes = await routesOf({
      'server/api/typed.ts': 'import type { X } from "x"\n// the webhook\nexport default defineStripeWebhook<X>({\n  on: { "charge.updated": (e: X) => e as unknown } satisfies X,\n})',
      'server/api/comment.ts': `// ${WEBHOOK}\n${OTHER}`,
      'server/api/block.ts': `/*\n${WEBHOOK}\n*/\n${OTHER}`,
      'server/api/text.ts': `const code = \`\n${WEBHOOK}\n\`\n${OTHER}`,
      'server/api/wrapped.ts': 'export default withLog(defineStripeWebhook({ on: {} }))',
      'server/api/named.ts': `export const hook = defineStripeWebhook({ on: {} })\n${OTHER}`,
    })

    expect(routes.map(({ route }) => route)).toEqual(['/api/typed'])
  })

  // A route rule for /api/stripe/webhook also applies to /api/stripe/Webhook and /api/stripe/webhook//,
  // which the webhook does not answer
  it.each([
    ['the same path with another method', 'webhook.post.ts', 'webhook.put.ts', false, false],
    ['a catch-all for the other methods', 'webhook.post.ts', '[...slug].ts', true, false],
    ['a catch-all for the same method', 'webhook.post.ts', '[...slug].post.ts', true, false],
    ['a catch-all behind a webhook for every method', 'webhook.ts', '[...slug].ts', true, false],
    ['a parameter', 'webhook.ts', '[name].ts', true, false],
    ['a neighbour', 'webhook.post.ts', 'webhooks.put.ts', true, true],
  ])('with %s (%s, %s): exact is %s, isolated is %s', async (_name, webhook, other, exact, isolated) => {
    const routes = await routesOf({ [`server/api/stripe/${webhook}`]: WEBHOOK, [`server/api/stripe/${other}`]: OTHER })

    expect(routes).toMatchObject([{ route: '/api/stripe/webhook', exact, isolated }])
  })

  it.each(['[tenant]', '[...slug]'])('is neither exact nor isolated for %s', async (name) => {
    expect(await routesOf({ [`server/api/stripe/${name}.post.ts`]: WEBHOOK })).toMatchObject([{ exact: false, isolated: false }])
  })

  it('reads the handlers of the config, which can also answer the path of a file', async () => {
    const routes = await routesOf({
      'server/api/webhook.post.ts': WEBHOOK,
      'handlers/hook.ts': WEBHOOK,
      'handlers/other.ts': OTHER,
      'node_modules/pkg/hook.ts': WEBHOOK,
    }, {
      serverHandlers: [
        { route: '/hook/', method: 'POST' as never, handler: '~~/handlers/hook' },
        { route: '/api/**', handler: '~~/handlers/other' },
        { route: '/pkg', handler: '~~/node_modules/pkg/hook.ts' },
        { route: '/virtual', handler: '#virtual/webhook' },
        { middleware: true, handler: '~~/handlers/hook' },
      ],
    })

    expect(routes).toEqual([
      { route: '/api/webhook', method: 'post', exact: true, isolated: false, file: 'server/api/webhook.post.ts' },
      { route: '/hook', method: 'post', exact: true, isolated: true, file: 'handlers/hook.ts' },
    ])
  })

  it('takes the file of the app when a layer has the same route', async () => {
    const layer = { 'layer/nuxt.config.ts': 'export default {}', 'layer/server/api/a.post.ts': WEBHOOK, 'layer/server/api/b.post.ts': WEBHOOK }
    const routes = await routesOf({ ...layer, 'nuxt.config.ts': 'export default { extends: ["./layer"] }', 'server/api/a.post.ts': OTHER })

    expect(routes).toMatchObject([{ route: '/api/b', exact: true, file: 'layer/server/api/b.post.ts' }])
  })
})

describe('matchesRoute', () => {
  it.each([
    ['/api/a', '/api/a', true],
    ['/api/A', '/api/a', true],
    ['/api/a/:x', '/api/A/b', true],
    ['/api/a', '/api/a/b', false],
    ['/api/a/b', '/api/a', false],
    ['/api/:x', '/api/a', true],
    ['/api/:x', '/api/a/b', false],
    ['/api/*/b', '/api/a/b', true],
    ['/api/a/**', '/api/a', true],
    ['/**:rest', '/api/a', true],
    ['/api/:path+', '/api/a/b', true],
    ['/other/**', '/api/a', false],
  ])('%s, %s: %s', (pattern, path, expected) => {
    expect(matchesRoute(pattern, path)).toBe(expected)
  })
})
