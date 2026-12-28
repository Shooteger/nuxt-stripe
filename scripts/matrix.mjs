#!/usr/bin/env node
// Installs the packed module (the file npm would publish) in a small app for every supported
// combination of Nuxt and Nitro, builds it, and checks the running server. This finds what the
// fixtures cannot: wrong version ranges, missing files, a missing dependency, a kit helper that
// behaves differently on another host.
//
//   node scripts/matrix.mjs                      all hosts, one after the other
//   node scripts/matrix.mjs nuxt-3 nuxt-4        only these hosts
//   node scripts/matrix.mjs --list               print the host names as JSON (for CI)
//   node scripts/matrix.mjs --tarball x.tgz      do not pack, use this file
//   node scripts/matrix.mjs --dir path --keep    where the apps are created, and keep them
//
// Needs the npm registry for the installs. Stripe is replaced by a local server.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

// Nuxt 5 leaves Vue to the project. `5x` is the newest prerelease until Nuxt 5 is stable
const nuxt5 = { 'nuxt': '5x', 'vue': '^3.5.0', 'vue-router': '^5.5.1' }

/**
 * - `portable`: the host has `nuxt/server` (Nuxt 4.6+), so a handler written with it is tested too
 * - `guard`: what a secret key in the public config does. `exit` stops the server at startup,
 *   `block` only answers pages with an error (@nuxt/kit 4.7 skips Nitro plugins on that host)
 * - `stripe`: other versions of the Stripe packages. `undefined` leaves one out
 * - `workers`: also build for Cloudflare Workers and run that in workerd. Nitro 2 has no environment
 *   at startup there
 * - `diagnostics`: Nuxt warnings that may name this module. Everything else fails the run
 * - `typeErrors`: known type errors of Nuxt itself
 */
const HOSTS = {
  // The lowest version of everything
  'nuxt-3.21.0': { deps: { nuxt: '3.21.0' }, stripe: { 'stripe': '20.0.0', '@stripe/stripe-js': '9.0.0' }, guard: 'exit', workers: true },
  'nuxt-3': { deps: { nuxt: '^3.21.0' }, guard: 'exit' },
  'nuxt-4': { deps: { nuxt: '^4.0.0' }, guard: 'exit', portable: true, workers: true },
  // Only the server part: @stripe/stripe-js is an optional peer dependency
  'nuxt-4-without-stripe-js': { deps: { nuxt: '^4.0.0' }, stripe: { '@stripe/stripe-js': undefined }, guard: 'exit', portable: true },
  'nuxt-4-nitro-3': { deps: { nuxt: '^4.0.0', nitro: 'latest' }, guard: 'exit', portable: true },
  'nuxt-5-nitro-3': { deps: { ...nuxt5, nitro: 'latest' }, guard: 'exit', portable: true },
  'nuxt-5-nitropack': {
    deps: { ...nuxt5, 'nitropack': 'latest', '@nuxt/nitropack-server': '5x' },
    guard: 'block',
    portable: true,
    // Both ask for a newer @nuxt/kit, which is not released yet
    diagnostics: ['NUXT_B8024', 'NUXT_B1040'],
    // Nuxt 5.0.0-alpha.1 does not type any server auto-import here, the explicit import works
    typeErrors: /^server\/api\/auto\.ts.*Cannot find name 'useServerStripe'/,
  },
}

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    list: { type: 'boolean' },
    keep: { type: 'boolean' },
    tarball: { type: 'string' },
    dir: { type: 'string' },
  },
})

if (flags.list) {
  console.log(JSON.stringify(Object.keys(HOSTS)))
  process.exit(0)
}

const names = positionals.length ? positionals : Object.keys(HOSTS)
const unknown = names.filter(name => !Object.hasOwn(HOSTS, name))
if (unknown.length) {
  console.error(`Unknown host: ${unknown.join(', ')}. Available: ${Object.keys(HOSTS).join(', ')}`)
  process.exit(1)
}

// Keys and telemetry of the machine running this must not reach the apps
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NUXT|NITRO)_|STRIPE/.test(name)))
Object.assign(baseEnv, { NUXT_TELEMETRY_DISABLED: '1', CI: '1', NO_COLOR: '1' })
delete baseEnv.FORCE_COLOR

function assert(condition, message, details = '') {
  if (!condition) throw new Error(details ? `${message}\n${details}` : message)
}

function run(command, args, cwd, env = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env: { ...baseEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => output += chunk)
    child.stderr.on('data', chunk => output += chunk)
    child.on('error', error => done({ code: 1, output: String(error) }))
    child.on('close', code => done({ code, output }))
  })
}

async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
}

const tail = (text, lines = 40) => text.trimEnd().split('\n').slice(-lines).join('\n')

// Answers every request like Stripe answers a wrong key and records the key it was called with
async function startStripeMock() {
  const keys = []
  const server = createServer((req, res) => {
    keys.push(req.headers.authorization)
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ object: 'balance', livemode: false }))
  })
  await new Promise(ready => server.listen(0, '127.0.0.1', ready))
  return { keys, port: server.address().port, close: () => { server.close(); server.closeAllConnections() } }
}

async function freePort() {
  const server = createServer()
  await new Promise(ready => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address()
  await new Promise(closed => server.close(closed))
  return port
}

// Starts the built app and waits until it answers or exits
async function startApp(cwd, env) {
  const port = await freePort()
  const child = spawn(process.execPath, ['.output/server/index.mjs'], {
    cwd,
    env: { ...baseEnv, HOST: '127.0.0.1', PORT: String(port), NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const app = { log: '', exitCode: undefined, url: `http://127.0.0.1:${port}` }
  child.stdout.on('data', chunk => app.log += chunk)
  child.stderr.on('data', chunk => app.log += chunk)
  const exited = new Promise(done => child.on('close', (code) => {
    app.exitCode = code
    done()
  }))
  app.get = async (path) => {
    // Like a browser: without the header, errors are answered with JSON instead of the error page
    const response = await fetch(app.url + path, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(15_000) })
    return { status: response.status, body: await response.text() }
  }
  app.stop = async () => {
    if (app.exitCode === undefined) child.kill('SIGKILL')
    await exited
  }

  const deadline = Date.now() + 20_000
  while (app.exitCode === undefined) {
    try {
      await app.get('/api/ping')
      return app
    }
    catch {
      if (Date.now() > deadline) {
        await app.stop()
        throw new Error(`The server did not answer within 20 s\n${tail(app.log)}`)
      }
      await new Promise(done => setTimeout(done, 100))
    }
  }
  return app
}

async function withApp(cwd, env, check) {
  const app = await startApp(cwd, env)
  try {
    await check(app)
  }
  catch (error) {
    throw new Error(`${error.message}\n--- server log\n${tail(app.log)}`, { cause: error })
  }
  finally {
    await app.stop()
  }
}

async function createApp(name, host, dir, tarball) {
  const cwd = join(dir, name)
  await rm(cwd, { recursive: true, force: true })
  await cp(join(root, 'test/matrix/app'), cwd, { recursive: true })
  if (host.portable) await cp(join(root, 'test/matrix/portable'), cwd, { recursive: true })
  await writeFile(join(cwd, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
    packageManager: pkg.packageManager,
    dependencies: {
      ...host.deps,
      '@shooteger/nuxt-stripe': `file:${tarball}`,
      'stripe': pkg.devDependencies.stripe,
      '@stripe/stripe-js': pkg.devDependencies['@stripe/stripe-js'],
      ...host.stripe,
    },
    devDependencies: {
      '@types/node': pkg.devDependencies['@types/node'],
      'typescript': pkg.devDependencies.typescript,
      'vue-tsc': pkg.devDependencies['vue-tsc'],
      ...host.workers && { miniflare: '^4.0.0' },
    },
  }, null, 2))
  // Nuxt 3 generates one tsconfig, later versions one per context (app, server, ...)
  await writeFile(join(cwd, 'tsconfig.json'), JSON.stringify(name.startsWith('nuxt-3')
    ? { extends: './.nuxt/tsconfig.json' }
    : { files: [], references: ['app', 'server', 'shared', 'node'].map(context => ({ path: `./.nuxt/tsconfig.${context}.json` })) }))
  // Its own workspace root. New Nuxt and Nitro releases are what this tests, so they are not held
  // back; the strict default layout shows a dependency the module forgot to declare.
  await writeFile(join(cwd, 'pnpm-workspace.yaml'), [
    'packages: []',
    'strictDepBuilds: false',
    'minimumReleaseAgeExclude:',
    ...['nuxt', '@nuxt/*', 'nitro', 'nitropack'].map(entry => `  - '${entry}'`),
    '',
  ].join('\n'))
  return cwd
}

async function installedVersion(cwd, name) {
  const manifest = await readFile(join(cwd, 'node_modules', name, 'package.json'), 'utf8').catch(() => undefined)
  return manifest && JSON.parse(manifest).version
}

async function testHost(name, dir, tarball) {
  const host = HOSTS[name]
  const cwd = await createApp(name, host, dir, tarball)
  const step = message => console.log(`[${name}] ${message}`)

  const install = await run('pnpm', ['install', '--no-frozen-lockfile'], cwd)
  assert(install.code === 0, 'install failed', tail(install.output))
  // Lists every package whose peer range does not fit, with the package that asks for it
  const peers = await run('pnpm', ['peers', 'check'], cwd)
  assert(!peers.output.includes('@shooteger/nuxt-stripe'), 'a peer range of this module does not fit', peers.output)
  const versions = []
  for (const dep of [...Object.keys(host.deps), 'stripe', '@stripe/stripe-js']) versions.push(`${dep} ${await installedVersion(cwd, dep) ?? 'not installed'}`)
  step(`installed: ${versions.join(', ')}`)

  const build = await run('pnpm', ['exec', 'nuxt', 'build'], cwd)
  await writeFile(join(cwd, 'build.log'), build.output)
  assert(build.code === 0, 'build failed', tail(build.output))
  await checkBuild(build.output, host, cwd)
  step('build ok')

  const typecheck = await run('pnpm', ['exec', 'nuxt', 'typecheck'], cwd)
  await writeFile(join(cwd, 'typecheck.log'), typecheck.output)
  const typeErrors = typecheck.output.split('\n').filter(line => /error TS\d+/.test(line) && !host.typeErrors?.test(line))
  assert(typecheck.code === 0 || (host.typeErrors && typeErrors.length === 0), 'typecheck failed', tail(typecheck.output))
  step('typecheck ok')

  const mock = await startStripeMock()
  try {
    await checkServer(cwd, host, mock)
  }
  finally {
    mock.close()
  }
  step(`server ok (secret key as publishable key: ${host.guard === 'exit' ? 'does not start' : 'pages answer 500'})`)

  if (host.workers) {
    await checkWorkers(cwd)
    step('workers ok')
  }

  if (!flags.keep) await rm(cwd, { recursive: true, force: true })
}

async function checkBuild(output, host, cwd) {
  // Nuxt prints "[warn] [NUXT_B1234] text", followed by lines that start with a space, a box
  // character or a dash
  for (const [text, code] of output.matchAll(/\[(NUXT_[A-Z]\d+)\].*(?:\n[\s╰│-].*)*/g)) {
    assert(
      host.diagnostics?.includes(code) || !text.includes('@shooteger/nuxt-stripe'),
      `the build reports ${code} for this module`, text,
    )
  }
  assert(!output.includes('NUXT_STRIPE_'), 'the build has a warning of this module', tail(output))

  let prerendered = false
  for (const path of await listFiles(join(cwd, '.output/server'))) {
    if (path.includes('node_modules') || !/\.m?js$/.test(path)) continue
    assert(!/listenSecrets|BroadcastChannel/.test(await readFile(path, 'utf8')), `code of the DevTools is in the build: ${path}`)
  }

  for (const path of await listFiles(join(cwd, '.output/public'))) {
    const content = await readFile(path, 'latin1')
    assert(!content.includes('sk_test_build'), `the secret key is in the public file ${path}`)
    assert(!content.includes('No secret key is configured'), `the messages of the server are in the public file ${path}`)
    if (path.endsWith('.html') && content.includes('pk_test_build')) prerendered = true
  }
  assert(prerendered, 'the prerendered page does not contain the public config')
}

async function checkServer(cwd, host, mock) {
  const mockEnv = { NUXT_STRIPE_OPTIONS_PORT: String(mock.port) }
  const routes = ['/api/alias', '/api/auto', ...(host.portable ? ['/api/portable'] : [])]
  // `/client-only` has `ssr: false`: its HTML comes from another code path of the renderer
  const pages = ['/', '/client-only']

  for (const [label, env, suffix] of [
    ['keys of the build', {}, 'build'],
    ['keys of the environment', { NUXT_STRIPE_SECRET_KEY: 'sk_test_env', NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_env' }, 'env'],
  ]) {
    await withApp(cwd, { ...mockEnv, ...env }, async (app) => {
      for (const route of routes) {
        mock.keys.length = 0
        const { status, body } = await app.get(route)
        assert(status === 200, `${label}: ${route} answered ${status}`, body)
        assert(body.replace(/\s/g, '') === '{"object":"balance","sameInstance":true}', `${label}: unexpected answer of ${route}`, body)
        assert(mock.keys.length === 1 && mock.keys[0] === `Bearer sk_test_${suffix}`, `${label}: ${route} called Stripe with the wrong key`, mock.keys.join())
      }
      for (const page of pages) {
        const { status, body } = await app.get(page)
        assert(status === 200, `${label}: ${page} answered ${status}`, body)
        assert(body.includes(`pk_test_${suffix}`), `${label}: the publishable key is missing in ${page}`, body)
        assert(!body.includes('sk_test_'), `${label}: the secret key is in ${page}`)
      }
      assert(!app.log.includes('@shooteger/nuxt-stripe'), `${label}: unexpected log output`)
    })
  }

  await withApp(cwd, { ...mockEnv, NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM: 'whsec_test' }, async (app) => {
    const { body } = await app.get('/api/client-hook')
    assert(JSON.parse(body).clients.join() === 'acct_1', 'the hook stripe:client did not run before the client was handed out', body)

    // From the installed package, like in the tests of an app
    const { mockStripeEvent, signStripeEvent } = await import(pathToFileURL(join(cwd, 'node_modules/@shooteger/nuxt-stripe/dist/test-utils/index.mjs')))
    for (const [secret, expected] of [['whsec_test', 200], ['whsec_forged', 400]]) {
      const request = await signStripeEvent(mockStripeEvent('payment_intent.succeeded'), secret)
      const { status } = await fetch(`${app.url}/api/webhook`, { method: 'POST', ...request })
      assert(status === expected, `the webhook answered ${status} to an event signed with ${secret}`)
    }
  })

  // Must never be served, however often somebody asks. With quotes: `docker run --env-file` keeps them
  for (const key of ['sk_test_LEAK', '\'sk_test_LEAK\'']) {
    await withApp(cwd, { ...mockEnv, NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: key }, async (app) => {
      if (host.guard === 'exit') {
        assert(app.exitCode !== undefined && app.exitCode !== 0, 'the server started with a secret key as publishable key')
      }
      else {
        assert(app.exitCode === undefined, 'the server stopped, so this host can use `guard: "exit"`')
        for (const page of [...pages, ...pages, '/missing']) {
          const { status, body } = await app.get(page)
          assert(!body.includes('LEAK'), `the secret key is in the answer of ${page}`)
          assert(status === 500, `${page} answered ${status} with a secret key as publishable key`)
        }
      }
      assert(app.log.includes('NUXT_STRIPE_E006'), 'the reason is not in the log')
      assert(!app.log.includes('LEAK'), 'the secret key is in the log')
    })
  }

  // Set after the start (server/plugins/late.ts): Nitro 2 uses it, the others do not
  await withApp(cwd, { ...mockEnv, LATE_PUBLISHABLE_KEY: 'sk_test_LEAK' }, async (app) => {
    for (const page of [...pages, '/missing']) {
      const { status, body } = await app.get(page)
      assert(!body.includes('LEAK'), `a secret key that was set after the start is in the answer of ${page}`)
      assert(status === 500 || body.includes('pk_test_build'), `${page} answered ${status} without a key`, body)
    }
    assert(!app.log.includes('LEAK'), 'the secret key is in the log')
  })

  // The old variables are not read. No warning, because the keys are configured
  await withApp(cwd, { ...mockEnv, NUXT_PUBLIC_STRIPE_KEY: 'sk_test_LEAK', NUXT_STRIPE_KEY: 'sk_test_LEAK' }, async (app) => {
    for (const page of pages) {
      const { status, body } = await app.get(page)
      assert(status === 200 && !body.includes('LEAK'), `NUXT_PUBLIC_STRIPE_KEY ended up in ${page}, or it answered ${status}`)
    }
    assert(!app.log.includes('@shooteger/nuxt-stripe'), 'unexpected log output about the old variables')
  })

  // Two mistakes that expose nothing: the server stays up and says what is wrong
  await withApp(cwd, { ...mockEnv, NUXT_STRIPE_SECRET_KEY: 'pk_test_WRONG' }, async (app) => {
    mock.keys.length = 0
    const { status, body } = await app.get('/api/alias')
    assert(status === 500 && mock.keys.length === 0, `a publishable key as secret key was used (${status})`, body)
    assert(app.log.includes('NUXT_STRIPE_E002'), 'the reason is not in the log')
    assert(!app.log.includes('WRONG'), 'the key is in the log')
  })
  await withApp(cwd, { ...mockEnv, NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_live_MIXED' }, async (app) => {
    const { status } = await app.get('/')
    assert(status === 200, `mixed keys: the page answered ${status}`)
    assert(app.log.split('NUXT_STRIPE_E007').length === 2, 'expected exactly one warning about mixed keys')
    assert(!app.log.includes('MIXED'), 'a key is in the log')
  })
}

async function checkWorkers(cwd) {
  const build = await run('pnpm', ['exec', 'nuxt', 'build'], cwd, { NITRO_PRESET: 'cloudflare_module' })
  assert(build.code === 0, 'the build for Cloudflare Workers failed', tail(build.output))

  const dir = join(cwd, '.output/server')
  const entry = join(dir, 'index.mjs')
  const files = (await listFiles(dir)).filter(path => path.endsWith('.mjs') && path !== entry)
  const modules = await Promise.all([entry, ...files].map(async path => ({
    type: 'ESModule',
    path: relative(dir, path),
    contents: await readFile(path, 'utf8'),
  })))

  const { Miniflare } = await import(pathToFileURL(createRequire(join(cwd, 'package.json')).resolve('miniflare')))
  for (const key of ['pk_test_env', 'sk_test_LEAK']) {
    const worker = new Miniflare({
      modules,
      host: '127.0.0.1',
      cf: false,
      compatibilityDate: '2026-05-22',
      bindings: { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: key },
      // The errors of the second run are expected
      handleRuntimeStdio: (...streams) => streams.forEach(stream => stream.resume()),
      // Nothing in this app may call another server
      outboundService: () => new Response(null, { status: 502 }),
    })
    try {
      for (const page of ['/', '/client-only', '/']) {
        const response = await worker.dispatchFetch(`http://localhost${page}`)
        const body = await response.text()
        assert(!body.includes('LEAK'), `workers: the secret key is in the answer of ${page}`)
        assert(response.status === (key.startsWith('pk') ? 200 : 500), `workers: ${page} answered ${response.status} with ${key}`, body)
        assert(response.status === 500 || body.includes(key), `workers: the publishable key is missing in ${page}`, body)
      }
    }
    finally {
      await worker.dispose()
    }
  }
}

const parent = resolve(flags.dir ?? tmpdir())
await mkdir(parent, { recursive: true })
const dir = await realpath(flags.dir ? parent : await mkdtemp(join(parent, 'nuxt-stripe-matrix-')))

let tarball = flags.tarball && resolve(flags.tarball)
if (!tarball) {
  const packDir = join(dir, 'pack')
  await rm(packDir, { recursive: true, force: true })
  const pack = await run('pnpm', ['pack', '--pack-destination', packDir], root)
  assert(pack.code === 0, 'packing failed', tail(pack.output))
  tarball = join(packDir, (await readdir(packDir)).find(file => file.endsWith('.tgz')))
}
console.log(`Testing ${tarball}`)

const failed = []
for (const name of names) {
  const start = Date.now()
  try {
    await testHost(name, dir, tarball)
    console.log(`[${name}] PASS (${Math.round((Date.now() - start) / 1000)} s)`)
  }
  catch (error) {
    failed.push(name)
    console.error(`[${name}] FAIL: ${error.message}`)
  }
}

if (!flags.keep && !flags.dir) await rm(dir, { recursive: true, force: true })
console.log(failed.length ? `Failed: ${failed.join(', ')}` : `All ${names.length} hosts passed`)
process.exitCode = failed.length ? 1 : 0
