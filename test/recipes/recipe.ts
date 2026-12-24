import { readFileSync } from 'node:fs'
import { transpile, ModuleKind, ScriptTarget } from 'typescript'
import type { StripeEventStore } from '../../src/runtime/types'

/**
 * Reads the code from the docs, so what is tested is what people copy.
 *
 * The recipes run against real servers when TEST_POSTGRES_URL or TEST_REDIS_URL is set, and are
 * skipped otherwise. Use an empty server: the Postgres test creates databases and roles.
 */
export function readRecipe(name: string) {
  const text = readFileSync(new URL(`../../docs/recipes/${name}.md`, import.meta.url), 'utf8')
  const blocks = (language: string) => Array.from(text.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, 'gm')), match => match[1]!)

  return {
    sql: blocks('sql'),
    async store(file: string): Promise<(client: unknown, leaseSeconds: number) => StripeEventStore> {
      const source = blocks('ts').find(block => block.startsWith(`// file: server/utils/${file}.ts\n`))!
      const code = transpile(source, { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 })
      return (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`))[file]
    },
  }
}

/** The database clients are not dependencies of this repository, so their names must not be seen by TypeScript */
export const importClient = (name: string) => import(/* @vite-ignore */ name)
