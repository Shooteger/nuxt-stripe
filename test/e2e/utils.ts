import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile, readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const appDir = fileURLToPath(new URL('./app', import.meta.url))
export const tmpDir = fileURLToPath(new URL('./.tmp', import.meta.url))
const nuxtBin = fileURLToPath(new URL('../../node_modules/nuxt/bin/nuxt.mjs', import.meta.url))

export type Mode = 'hybrid' | 'spa' | 'static'
type Env = Record<string, string>

export const outputDir = (name: string) => join(tmpDir, name, 'output')

// Keys and settings of the machine running this must not reach the apps
function cleanEnv(env: Env): NodeJS.ProcessEnv {
  const base = Object.entries(process.env).filter(([name]) => !/^(?:NUXT|NITRO|E2E)_|STRIPE|^(?:FORCE_COLOR|NODE_ENV)$/.test(name))
  return { ...Object.fromEntries(base), NO_COLOR: '1', NUXT_TELEMETRY_DISABLED: '1', ...env }
}

function start(args: string[], env: Env) {
  const child = spawn(process.execPath, args, { env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] })
  const running = { child, log: '', exited: new Promise<number | null>(done => child.on('close', done)) }
  // Also when the tests are cancelled
  const kill = () => child.kill('SIGKILL')
  process.once('exit', kill)
  child.once('close', () => process.off('exit', kill))
  child.stdout.on('data', chunk => running.log += chunk)
  child.stderr.on('data', chunk => running.log += chunk)
  return running
}

async function stop(child: ChildProcess, exited: Promise<unknown>) {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  await exited
}

/** Runs `nuxt build` or `nuxt generate` with its own build and output directory */
export async function buildApp(command: 'build' | 'generate', name: string, mode: Mode, env: Env = {}) {
  const run = start([nuxtBin, command, appDir], { E2E_MODE: mode, E2E_DIR: join(tmpDir, name), ...env })
  return { code: await run.exited, log: run.log }
}

async function freePort() {
  const server = createServer()
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  await new Promise(closed => server.close(closed))
  return port
}

export interface RunningApp {
  url: string
  log: () => string
  stop: () => Promise<void>
}

async function waitForApp(url: string, running: ReturnType<typeof start>, timeout: number) {
  const app = {
    url,
    log: () => running.log,
    stop: () => stop(running.child, running.exited),
    /** Like Ctrl+C or a process manager, and waits for the end */
    end: (signal: 'SIGINT' | 'SIGTERM') => running.child.kill(signal) && running.exited,
  }
  let exited = false
  void running.exited.then(() => exited = true)
  const deadline = Date.now() + timeout
  while (!exited) {
    const ready = await fetch(url, { signal: AbortSignal.timeout(timeout) }).then(response => response.status < 500, () => false)
    if (ready) return app
    if (Date.now() > deadline) {
      await app.stop()
      throw new Error(`${url} did not answer in time\n${running.log}`)
    }
    await new Promise(done => setTimeout(done, 100))
  }
  throw new Error(`The server stopped with exit code ${await running.exited}\n${running.log}`)
}

/** Starts the server of a build, until it answers. Fails with its log when it stops instead */
export async function startBuild(name: string, env: Env = {}) {
  const port = String(await freePort())
  const running = start([join(outputDir(name), 'server/index.mjs')], { HOST: '127.0.0.1', PORT: port, NITRO_HOST: '127.0.0.1', NITRO_PORT: port, ...env })
  return waitForApp(`http://127.0.0.1:${port}/plain`, running, 20_000).then(app => ({ ...app, url: new URL(app.url).origin }))
}

export async function startDev(dir: string, env: Env = {}) {
  const port = String(await freePort())
  const running = start([nuxtBin, 'dev', dir, '--no-fork', '--host', '127.0.0.1', '--port', port], env)
  return waitForApp(`http://127.0.0.1:${port}/plain`, running, 60_000).then(app => ({ ...app, url: new URL(app.url).origin }))
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }

/** A plain file host: no server code, no fallback except 404.html */
export async function startStatic(name: string): Promise<RunningApp> {
  const root = join(outputDir(name), 'public')
  const server = createServer(async (req, res) => {
    let path = join(root, decodeURIComponent(new URL(req.url ?? '/', 'http://static').pathname))
    if ((await stat(path).catch(() => undefined))?.isDirectory()) path = join(path, 'index.html')
    const file = await readFile(path).catch(() => undefined)
    res.writeHead(file ? 200 : 404, { 'content-type': TYPES[file ? extname(path) : '.html'] ?? 'application/octet-stream' })
    res.end(file ?? await readFile(join(root, '404.html')))
  })
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    log: () => '',
    stop: () => new Promise((done) => {
      server.close(() => done())
      server.closeAllConnections()
    }),
  }
}

/** Every file below a directory with its content, or nothing when the directory does not exist */
export async function readFiles(dir: string) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return Promise.all(entries.filter(entry => entry.isFile()).map(async (entry) => {
    const path = join(entry.parentPath, entry.name)
    return { path, content: await readFile(path, 'latin1') }
  }))
}
