import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// The real script, git and changelogen. GitHub is a bare repository in a folder, npm a local
// server, and `pnpm` and `gh` are stand-ins, so nothing of this can reach the outside.
const root = fileURLToPath(new URL('../..', import.meta.url))
const changelogen = join(root, 'node_modules/changelogen/dist/cli.mjs')

const TOOL = `#!${process.execPath}
const { appendFileSync, cpSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { basename, join } = require('node:path')
const tool = basename(process.argv[1])
const args = process.argv.slice(2)
const call = [tool, ...args].join(' ')
const { STATE, NPM_REGISTRY, FAIL, SKIP, DURING, DO } = process.env
const release = join(STATE, 'release-' + args[2] + '.json')
appendFileSync(join(STATE, 'calls'), call.split('\\n')[0] + '\\n')
if (FAIL && call.startsWith(FAIL)) {
  console.error('failed on purpose')
  process.exit(1)
}
if (DURING && call.startsWith(DURING)) spawnSync('sh', ['-ec', DO], { stdio: 'inherit', cwd: join(STATE, 'repo'), env: { ...process.env, CLONE: process.cwd(), RELEASE: process.ppid } })
if (SKIP && call.startsWith(SKIP)) process.exit(0)
const exec = (command, ...params) => {
  const { status } = spawnSync(command, params, { stdio: 'inherit' })
  if (status !== 0) process.exit(1)
}

async function main() {
  if (tool === 'gh' && args[1] === 'view') {
    if (!existsSync(release)) {
      console.error('release not found')
      process.exit(1)
    }
    console.log(readFileSync(release, 'utf8'))
  }
  if (tool === 'gh' && args[1] === 'create') {
    // Like --verify-tag
    if (!spawnSync('git', ['ls-remote', 'origin', 'refs/tags/' + args[2]]).stdout.length) process.exit(1)
    writeFileSync(release, JSON.stringify({ tagName: args[2], isDraft: false, url: 'https://github.test/' + args[2], notes: args[args.indexOf('--notes') + 1] }))
  }
  // changelogen asks a server for the names of the authors
  if (tool === 'pnpm' && args[0] === 'exec') exec(process.execPath, '--import', 'data:text/javascript,globalThis.fetch=()=>Promise.reject(new Error())', ${JSON.stringify(changelogen)}, ...args.slice(2))
  if (tool === 'pnpm' && args[0] === 'pack') {
    const folder = join(STATE, 'packed')
    cpSync('package.json', join(folder, 'package/package.json'))
    exec('tar', '-czf', join(args[2], 'demo.tgz'), '-C', folder, 'package')
  }
  if (tool === 'pnpm' && args[0] === 'publish') await fetch(NPM_REGISTRY, { method: 'PUT', headers: { version: JSON.parse(readFileSync('package.json', 'utf8')).version }, body: readFileSync(args[1]) })
}
main()
`

let folder: string
let repo: string
let registry: Server
/** The versions on npm with the checksum of their package */
let npm: Record<string, string>
let registryStatus: number | undefined

const gitEnv = () => ({ PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: '1' })
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const onGithub = (ref: string) => git('ls-remote', 'origin', ref).split('\t')[0]
const calls = () => existsSync(join(folder, 'calls')) ? readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n') : []
const called = (start: string) => calls().filter(call => call.startsWith(start))
const version = () => JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version

function commit(message: string) {
  writeFileSync(join(repo, 'file'), message)
  git('add', '.')
  git('commit', '-qm', message)
}

function release(args: string[] = [], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [join(root, 'scripts/release.mjs'), ...args], {
    cwd: repo,
    env: {
      ...gitEnv(),
      PATH: `${join(folder, 'bin')}${delimiter}${process.env.PATH}`,
      STATE: folder,
      NPM_REGISTRY: `http://127.0.0.1:${(registry.address() as AddressInfo).port}`,
      RELEASE_WAIT: '1',
      TMPDIR: join(folder, 'temp'),
      ...env,
    },
  })
  let output = ''
  child.stdout.on('data', chunk => output += chunk)
  child.stderr.on('data', chunk => output += chunk)
  return new Promise<{ code: number | null, output: string }>(resolve => child.on('close', code => resolve({ code, output })))
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nuxt-stripe-release-test-'))
  repo = join(folder, 'repo')
  mkdirSync(join(folder, 'bin'))
  mkdirSync(join(folder, 'temp'))
  mkdirSync(repo)
  for (const tool of ['pnpm', 'gh']) {
    writeFileSync(join(folder, 'bin', tool), TOOL)
    chmodSync(join(folder, 'bin', tool), 0o755)
  }
  writeFileSync(join(folder, '.gitconfig'), '[user]\n  name = Ada\n  email = ada@example.com\n[init]\n  defaultBranch = main\n')

  npm = {}
  registryStatus = undefined
  registry = createServer(async (req, res) => {
    if (req.method === 'PUT') {
      const hash = createHash('sha512')
      for await (const chunk of req) hash.update(chunk)
      npm[String(req.headers.version)] ??= `sha512-${hash.digest('base64')}`
      return res.end()
    }
    const integrity = npm[req.url!.replace('/@acme%2Fdemo/', '')]
    res.statusCode = registryStatus ?? (integrity ? 200 : 404)
    res.end(JSON.stringify({ dist: { integrity } }))
  })
  await new Promise<void>(resolve => registry.listen(0, '127.0.0.1', resolve))

  execFileSync('git', ['init', '--quiet', '--bare', join(folder, 'github.git')], { env: gitEnv() })
  git('init', '--quiet')
  git('remote', 'add', 'origin', join(folder, 'github.git'))
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: '@acme/demo', version: '1.0.0', repository: { url: 'git+https://github.com/acme/demo.git' } }, null, 2))
  // Only versions that were made with this script can be continued
  mkdirSync(join(repo, 'scripts'))
  writeFileSync(join(repo, 'scripts/release.mjs'), '')
  writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n\n\n## v1.0.0\n\nThe old text\n')
  commit('feat: start')
  git('tag', '-am', 'v1.0.0', 'v1.0.0')
  commit('fix: a problem')
  git('push', '--quiet', '--follow-tags', 'origin', 'main')
  npm['1.0.0'] = 'the last one'
  writeFileSync(join(folder, 'release-v1.0.0.json'), '{}')
})

afterEach(async () => {
  registry.closeAllConnections()
  await new Promise(resolve => registry.close(resolve))
  const left = readdirSync(join(folder, 'temp')).filter(name => name.startsWith('nuxt-stripe-release-'))
  rmSync(folder, { recursive: true, force: true })
  // The clone is removed, also after an error or a signal
  expect(left).toEqual([])
})

/** Nothing outside and nothing here has changed */
function expectUntouched(head: string) {
  expect(git('rev-parse', 'HEAD')).toBe(head)
  expect(git('tag')).toBe('v1.0.0')
  expect(git('status', '--porcelain')).toBe('')
  expect(version()).toBe('1.0.0')
  expect(onGithub('refs/heads/main')).toBe(head)
  expect(onGithub('refs/tags/v1.0.1')).toBe('')
  expect(called('pnpm publish')).toEqual([])
  expect(called('gh release create')).toEqual([])
}

describe('pnpm release', { timeout: 30_000 }, () => {
  it('makes the commit, the tag, the version on npm and the release on GitHub, in this order', async () => {
    const { code, output } = await release()

    expect(output).toContain('v1.0.1 is released')
    expect(code).toBe(0)
    expect(version()).toBe('1.0.1')
    expect(onGithub('refs/heads/main')).toBe(git('rev-parse', 'HEAD'))
    expect(onGithub('refs/tags/v1.0.1')).toBe(git('rev-parse', 'refs/tags/v1.0.1'))
    expect(git('rev-parse', 'v1.0.1^{commit}')).toBe(git('rev-parse', 'HEAD'))
    expect(Object.keys(npm)).toEqual(['1.0.0', '1.0.1'])
    const { notes } = JSON.parse(readFileSync(join(folder, 'release-v1.0.1.json'), 'utf8'))
    expect(notes).toContain('A problem')
    expect(notes).not.toContain('The old text')

    const order = ['pnpm run lint', 'pnpm run test:e2e', 'pnpm exec changelogen', 'pnpm pack', 'pnpm publish', 'gh release create']
    expect(calls().map(call => order.find(start => call.startsWith(start))).filter(Boolean)).toEqual(order)
    expect(called('pnpm publish')[0]).toContain('--tag latest')
    // changelogen would do it before the tag is on GitHub
    expect(called('pnpm exec changelogen')[0]).toContain('--no-github')
  })

  it('releases the version that you name, a prerelease as "next"', async () => {
    const { code } = await release(['2.0.0-rc.1'])

    expect(code).toBe(0)
    expect(Object.keys(npm)).toEqual(['1.0.0', '2.0.0-rc.1'])
    expect(called('pnpm publish')[0]).toContain('--tag next')
    expect(readFileSync(join(folder, 'calls'), 'utf8')).toContain('gh release create v2.0.0-rc.1')
  })

  it.each([
    ['a check', 'pnpm run test:types'],
    ['changelogen', 'pnpm exec'],
    ['the build', 'pnpm pack'],
  ])('changes nothing when %s fails', async (_, FAIL) => {
    const head = git('rev-parse', 'HEAD')
    const { code } = await release([], { FAIL })

    expect(code).toBe(1)
    expectUntouched(head)
  })

  it.each([
    ['a check changes files', { DURING: 'pnpm run test', DO: 'echo other > "$CLONE/file"' }],
    ['the build changes files', { DURING: 'pnpm pack', DO: 'echo other > "$CLONE/file"' }],
    // It ends without an error code after most errors
    ['changelogen does nothing', { SKIP: 'pnpm exec' }],
  ])('changes nothing when %s', async (_, env) => {
    const head = git('rev-parse', 'HEAD')
    const { code } = await release([], env)

    expect(code).toBe(1)
    expectUntouched(head)
  })

  it('is not finished with a draft on GitHub', async () => {
    writeFileSync(join(folder, 'release-v1.0.1.json'), '{ "isDraft": true }')
    const { code, output } = await release()

    expect(output).toContain('not a published release')
    expect(code).toBe(1)
  })

  it('changes nothing when GitHub does not take the push', async () => {
    const head = git('rev-parse', 'HEAD')
    const hook = join(folder, 'github.git/hooks/pre-receive')
    mkdirSync(join(folder, 'github.git/hooks'), { recursive: true })
    writeFileSync(hook, '#!/bin/sh\nexit 1\n')
    chmodSync(hook, 0o755)
    const { code } = await release()

    expect(code).toBe(1)
    expectUntouched(head)
  })

  it.each([
    ['npm', 'pnpm publish'],
    ['GitHub', 'gh release create'],
  ])('continues with the same version after %s failed', async (_, FAIL) => {
    const first = await release([], { FAIL })
    expect(first.code).toBe(1)
    expect(first.output).toContain('run "pnpm release" again')

    const head = git('rev-parse', 'HEAD')
    rmSync(join(folder, 'calls'))
    const second = await release()

    expect(second.output).toContain('v1.0.1 is released')
    expect(second.code).toBe(0)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(Object.keys(npm)).toEqual(['1.0.0', '1.0.1'])
    expect([...called('pnpm run'), ...called('pnpm exec')]).toEqual([])
    expect(called('pnpm publish')).toHaveLength(FAIL.startsWith('pnpm') ? 1 : 0)
  })

  describe('while you go on working', () => {
    const COMMIT = 'echo work > mine; git add mine; git commit -qm "fix: my work"'

    it('releases the commit from the start, and keeps yours', async () => {
      const head = git('rev-parse', 'HEAD')
      const { code, output } = await release([], { DURING: 'pnpm run lint', DO: `${COMMIT}; echo open > file` })

      expect(output).toContain('Run "git pull"')
      expect(code).toBe(0)
      expect(onGithub('refs/heads/main')).toBe(git('rev-parse', 'v1.0.1^{commit}'))
      expect(git('rev-parse', 'v1.0.1~1')).toBe(head)
      expect(git('log', '-1', '--format=%s')).toBe('fix: my work')
      expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('open\n')
    })

    it('leaves another branch and your changes alone', async () => {
      const { code } = await release([], { DURING: 'pnpm pack', DO: 'git switch -qc other; echo mine >> CHANGELOG.md; git tag mine' })

      expect(code).toBe(0)
      expect(git('branch', '--show-current')).toBe('other')
      expect(git('log', '-1', '--format=%s')).toBe('fix: a problem')
      expect(readFileSync(join(repo, 'CHANGELOG.md'), 'utf8')).toContain('mine')
      expect(git('tag')).toBe('mine\nv1.0.0\nv1.0.1')
    })
  })

  /** Somebody else pushes to GitHub */
  const others = (command: string) => `git clone -q ../github.git ../other; cd ../other; git commit -q --allow-empty -m "fix: other"; ${command}`

  it.each([
    ['commits', 'git push -q origin main'],
    ['this tag', 'git tag v1.0.1; git push -q origin v1.0.1'],
  ])('publishes and changes nothing when GitHub got %s in the meantime', async (what, command) => {
    const head = git('rev-parse', 'HEAD')
    const { code } = await release([], { DURING: 'pnpm pack', DO: others(command) })

    expect(code).toBe(1)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('tag')).toBe('v1.0.0')
    // The commit and the tag together or none of them
    if (what === 'commits') expect(onGithub('refs/tags/v1.0.1')).toBe('')
    else expect(onGithub('refs/heads/main')).toBe(head)
    expect(called('pnpm publish')).toEqual([])
  })

  it.each([[[]], [['1.0.1']]])('finishes the last version first, also with newer commits (%j)', async (args) => {
    await release(args, { FAIL: 'pnpm publish' })
    execFileSync('sh', ['-ec', others('git push -q origin main')], { cwd: repo, env: gitEnv() })
    const head = git('rev-parse', 'HEAD')
    commit('fix: later')
    const { code } = await release(args)

    expect(code).toBe(0)
    expect(Object.keys(npm)).toEqual(['1.0.0', '1.0.1'])
    expect(git('rev-parse', 'v1.0.1^{commit}')).toBe(head)
    expect(git('log', '-1', '--format=%s')).toBe('fix: later')
  })

  it('skips an unfinished version when you name a higher one', async () => {
    await release([], { FAIL: 'pnpm publish' })
    commit('fix: the build')
    expect((await release(['1.0.2'])).code).toBe(0)
    expect(Object.keys(npm)).toEqual(['1.0.0', '1.0.2'])
  })

  it('does not touch a version from before this script', async () => {
    git('rm', '-q', 'scripts/release.mjs')
    git('commit', '-qm', 'chore: old')
    git('tag', '-f', '-am', 'v1.0.0', 'v1.0.0')
    commit('fix: another problem')
    git('push', '--quiet', '--force', 'origin', 'main', 'v1.0.0')
    npm = {}
    expect((await release()).code).toBe(0)
    expect(Object.keys(npm)).toEqual(['1.0.1'])
  })

  it('does nothing when it runs again after a release', async () => {
    await release()
    rmSync(join(folder, 'calls'))
    const { code, output } = await release()

    expect(output).toContain('nothing to release')
    expect(code).toBe(0)
    expect([...called('pnpm run'), ...called('pnpm publish')]).toEqual([])
  })

  it.each(['INT', 'TERM', 'HUP'])('changes nothing after SIG%s', async (signal) => {
    const head = git('rev-parse', 'HEAD')
    const { code } = await release([], { DURING: 'pnpm pack', DO: `kill -${signal} $RELEASE; sleep 0.2` })

    expect(code).toBe(1)
    expectUntouched(head)
  })

  it('leaves nothing behind after a dry run', async () => {
    const head = git('rev-parse', 'HEAD')
    const { code, output } = await release(['--dry-run'])

    expect(code).toBe(0)
    expect(output).toContain('v1.0.1 would be released')
    expectUntouched(head)
  })

  it('stops after the push for the workflow, and later only adds the release on GitHub', async () => {
    expect((await release(['--prepare'])).code).toBe(0)
    expect(onGithub('refs/tags/v1.0.1')).toBe(git('rev-parse', 'refs/tags/v1.0.1'))
    expect(npm['1.0.1']).toBeUndefined()

    npm['1.0.1'] = 'made by the workflow'
    expect((await release()).code).toBe(0)
    expect(called('pnpm publish')).toEqual([])
    expect(called('gh release create')).toHaveLength(1)
  })

  describe('changes nothing', () => {
    let head: string
    beforeEach(() => {
      head = git('rev-parse', 'HEAD')
    })

    async function expectRefused(text: string, args: string[] = [], env = {}) {
      const { code, output } = await release(args, env)
      expect(output).toContain(text)
      expect(code).toBe(1)
      expect([...called('pnpm run'), ...called('pnpm exec')]).toEqual([])
    }

    it('without a login', async () => {
      await expectRefused('not logged in to npm', [], { FAIL: 'pnpm whoami' })
      await expectRefused('not logged in to GitHub', [], { FAIL: 'gh auth' })
      expectUntouched(head)
    })

    it('for a wrong or lower version', async () => {
      await expectRefused('Usage', ['4'])
      await expectRefused('Usage', ['--major'])
      await expectRefused('Usage', ['1.01.0'])
      await expectRefused('Usage', ['2.0.0-rc..1'])
      await expectRefused('not higher than the current version', ['0.9.0'])
      await expectRefused('not higher than the current version', ['1.0.0'])
      await expectRefused('not higher than the current version', ['1.0.0-rc.1'])
      expectUntouched(head)
    })

    it('with changes that are not committed, and keeps them', async () => {
      writeFileSync(join(repo, 'package.json'), '{}')
      await expectRefused('not committed')
      expect(readFileSync(join(repo, 'package.json'), 'utf8')).toBe('{}')
    })

    it('on another branch', async () => {
      git('switch', '--quiet', '-c', 'other')
      await expectRefused('You are on "other"')
      expectUntouched(head)
    })

    it('when GitHub has newer commits', async () => {
      commit('fix: from somebody else')
      git('push', '--quiet', 'origin', 'main')
      git('reset', '--quiet', '--hard', head)
      await expectRefused('Run "git pull"')
      expect(git('rev-parse', 'HEAD')).toBe(head)
    })
  })

  it('changes nothing when npm gives no answer or already has the version', async () => {
    const head = git('rev-parse', 'HEAD')
    registryStatus = 500
    expect((await release()).output).toContain('answered 500')
    expectUntouched(head)

    registryStatus = undefined
    npm['1.0.1'] = 'an older one'
    expect((await release()).output).toContain('is already on npm')
    expectUntouched(head)
  })

  it('says so when npm has another package than the one that was built', async () => {
    // The first try built and sent another file
    registry.prependListener('request', (req) => {
      if (req.method === 'PUT') npm[String(req.headers.version)] = 'something else'
    })
    const { code, output } = await release()

    expect(output).toContain('another package')
    expect(code).toBe(1)
  })
})
