#!/usr/bin/env node
// Checks the documentation against the code. Needs a build (`nuxt-module-build build`).
//
// - Type-checks each `ts` block that starts with `// file: <path>` and each `vue` block that starts
//   with `<!-- file: <path> -->`. The blocks of one Markdown file form one Nuxt app, so they can use
//   each other. `nuxt.config.ts` may appear more than once.
// - Compares the tables of error codes with src/runtime/errors.ts.
import { execFile } from 'node:child_process'
import { glob, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ERRORS } from '../dist/runtime/errors.js'

const root = fileURLToPath(new URL('..', import.meta.url))
// Inside of the repository: the blocks import the packages that are installed there, and this one by its name
const tmp = join(root, '.tmp/docs')

const CODE_TABLES = ['docs/errors.md', 'skills/nuxt-stripe/SKILL.md']
const BLOCK = /^```(?:ts\n\/\/ file: (\S+)|vue\n<!-- file: (\S+) -->)\n([\s\S]*?)^```$/gm

const problems = []
let blocks = 0

async function run(bin, args) {
  try {
    await promisify(execFile)(join(root, 'node_modules/.bin', bin), args, { cwd: root, maxBuffer: 2 ** 26 })
  }
  catch (error) {
    return `${error.stdout}${error.stderr}` || String(error)
  }
}

async function checkCode(doc) {
  const text = await readFile(join(root, doc), 'utf8')
  const app = join(tmp, doc.replace(/\W+/g, '-'))
  const files = new Map()

  for (const { 1: ts, 2: vue, 3: code, index } of text.matchAll(BLOCK)) {
    blocks++
    const line = text.slice(0, index).split('\n').length
    const path = (ts ?? vue).replace(/^nuxt\.config\.ts$/, `config/nuxt-${line}.ts`)
    if (files.has(path)) problems.push(`${doc}:${line} uses the path ${path} a second time`)
    // Empty lines first, so an error has the line number of the Markdown file
    files.set(path, '\n'.repeat(line + 1) + code)
  }
  if (!files.size) return

  files.set('nuxt.config.ts', `export default defineNuxtConfig({
  modules: ['nuxt-security', 'nuxt-csurf', '../../../src/module'],
  runtimeConfig: { siteUrl: '', proPriceId: '' },
  future: { compatibilityVersion: 4 },
})\n`)
  const isNode = path => /^(?:config|test)\//.test(path)
  const references = ['.nuxt/tsconfig.app.json', '.nuxt/tsconfig.server.json']
  if ([...files.keys()].some(isNode)) {
    references.push('tsconfig.node.json')
    files.set('tsconfig.node.json', JSON.stringify({
      extends: './.nuxt/tsconfig.node.json',
      include: ['.nuxt/nuxt.node.d.ts', 'config', 'test'],
      exclude: [],
    }))
  }
  files.set('tsconfig.json', JSON.stringify({ files: [], references: references.map(path => ({ path })) }))

  // Without this folder Nuxt takes the whole project for the app
  await mkdir(join(app, 'app'), { recursive: true })
  for (const [path, code] of files) {
    await mkdir(dirname(join(app, path)), { recursive: true })
    await writeFile(join(app, path), code)
  }

  const output = await run('nuxi', ['prepare', app]) ?? await run('vue-tsc', ['--build', '--noEmit', join(app, 'tsconfig.json')])
  if (output) problems.push(`${doc}\n${output.trim().replaceAll(`${app.slice(root.length)}/`, '  ')}`)
}

async function checkTable(doc) {
  const text = await readFile(join(root, doc), 'utf8')
  const actual = text.split('\n').filter(line => line.startsWith('| `NUXT_STRIPE_'))
  const expected = Object.entries(ERRORS).map(([code, { cause, fix }]) => `| \`${code}\` | ${cause} | ${fix} |`.replaceAll('<', '\\<'))
  if (actual.join('\n') !== expected.join('\n')) {
    const wrong = actual.filter(line => !expected.includes(line)).map(line => `- ${line}`)
    const missing = expected.filter(line => !actual.includes(line)).map(line => `+ ${line}`)
    problems.push([`${doc}: the table of error codes differs from src/runtime/errors.ts`, ...wrong, ...missing].join('\n'))
  }
}

const docs = ['README.md', 'MIGRATION.md', ...await Array.fromAsync(glob(['docs/**/*.md', 'skills/**/*.md'], { cwd: root }))]
await rm(tmp, { recursive: true, force: true })
try {
  await Promise.all(CODE_TABLES.map(checkTable))
  const queue = [...docs]
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let doc = queue.shift(); doc; doc = queue.shift()) await checkCode(doc)
  }))
}
finally {
  await rm(tmp, { recursive: true, force: true })
}

if (problems.length) {
  console.error(problems.join('\n\n'))
  process.exit(1)
}
console.log(`${blocks} code blocks in ${docs.length} files and ${CODE_TABLES.length} tables of error codes are fine.`)
