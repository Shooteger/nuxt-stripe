#!/usr/bin/env node
// One command for a whole release: `pnpm release`
//
//   checks -> version, changelog, commit, tag -> package -> push -> npm -> GitHub release -> compare
//
// - Until the push nothing leaves this machine, and a failure undoes the commit and the tag.
// - After the push run the same command again: it continues with the same version and skips what is
//   already done. The push comes before npm, because a version on npm can not be taken back.
//
//   pnpm release              the version comes from the commits
//   pnpm release 4.0.0        this version
//   pnpm release --dry-run    everything up to the package, then undo it
//   pnpm release:prepare      stops after the push, for the workflow "Release" on GitHub
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const BRANCH = 'main'
const CHECKS = ['lint', 'test', 'test:types', 'test:e2e']
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i
const registry = process.env.NPM_REGISTRY ?? 'https://registry.npmjs.org'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const prepare = args.includes('--prepare')
const [wanted, ...rest] = args.filter(arg => arg !== '--dry-run' && arg !== '--prepare')

let isInterrupted = false

class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message)
}

async function step(text) {
  // Lets a Ctrl+C arrive that the last program did not end with an error
  await sleep(1)
  if (isInterrupted) fail('Stopped.')
  console.log(`\n> ${text}`)
}

/** Runs a program without a shell. `run` shows its output, `read` returns it. */
function spawn(command, params, options) {
  const result = spawnSync(command, params, { encoding: 'utf8', ...options })
  if (result.error) fail(`${command} did not start: ${result.error.message}`)
  return result
}

function run(command, ...params) {
  const { status } = spawn(command, params, { stdio: 'inherit' })
  if (status !== 0) fail(`"${command} ${params.join(' ')}" failed.`)
}

function read(command, ...params) {
  const { status, stdout, stderr } = spawn(command, params)
  if (status !== 0) fail(`"${command} ${params.join(' ')}" failed.\n${stderr}`)
  return stdout.trim()
}

const works = (command, ...params) => {
  const { status, error } = spawnSync(command, params, { stdio: 'ignore' })
  return !error && status === 0
}

const manifest = () => JSON.parse(readFileSync('package.json', 'utf8'))
const isClean = () => read('git', 'status', '--porcelain') === ''
const localTag = tag => works('git', 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}`)
  ? read('git', 'rev-parse', `refs/tags/${tag}`)
  : undefined
const remoteRef = ref => read('git', 'ls-remote', 'origin', ref).split(/\s/)[0] || undefined

/** The version on npm, or undefined when npm does not have it */
async function published(name, version) {
  const response = await fetch(`${registry}/${name.replace('/', '%2F')}/${version}`, { cache: 'no-store' })
  if (response.status === 404) return undefined
  // Anything but "not found" says nothing about the version
  if (!response.ok) fail(`The npm registry answered ${response.status}, cannot tell whether ${version} is published.`)
  return response.json()
}

/** `owner/name` of the GitHub repository */
function repository({ repository: { url } }) {
  const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)
  return match ? match[1] : fail(`${url} is no repository on GitHub.`)
}

function githubRelease(repo, tag) {
  const { status, stdout, stderr } = spawn('gh', ['release', 'view', tag, '--repo', repo, '--json', 'tagName,isDraft,url'])
  if (status === 0) return JSON.parse(stdout)
  if (/release not found/i.test(stderr)) return undefined
  return fail(`GitHub did not say whether the release ${tag} exists.\n${stderr}`)
}

/** The part of the changelog about one version, without its heading */
function changelog(version) {
  const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n')
  const start = lines.indexOf(`## v${version}`)
  if (start === -1) fail(`CHANGELOG.md has no entry for v${version}.`)
  const end = lines.findIndex((line, index) => index > start && /^## v\d/.test(line))
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim()
}

const isLower = (a, b) => {
  const [x, y] = [a, b].map(version => version.split('-')[0].split('.').map(Number))
  const index = x.findIndex((part, i) => part !== y[i])
  return index !== -1 && x[index] < y[index]
}

/** Everything that would stop the release later, all at once and before anything is changed */
function problems(current) {
  const found = []
  const branch = read('git', 'branch', '--show-current')
  if (branch !== BRANCH) found.push(`You are on "${branch}", releases are made from "${BRANCH}".`)
  run('git', 'fetch', 'origin', BRANCH)
  if (!works('git', 'merge-base', '--is-ancestor', `refs/remotes/origin/${BRANCH}`, 'HEAD')) {
    found.push(`GitHub has commits on "${BRANCH}" that you do not have. Run "git pull".`)
  }
  if (!prepare) {
    if (!works('pnpm', 'whoami')) found.push('You are not logged in to npm. Run "pnpm login".')
    if (!works('gh', 'auth', 'status', '--hostname', 'github.com')) found.push('You are not logged in to GitHub. Run "gh auth login".')
  }
  if (wanted && isLower(wanted, current)) found.push(`${wanted} is lower than the current version ${current}.`)
  if (wanted && localTag(`v${wanted}`)) found.push(`The tag v${wanted} already exists.`)
  return found
}

/** Version, changelog, commit and tag. Returns the new version. */
function bump(before, current) {
  // `--no-github`: changelogen makes the release on GitHub before the tag is there, and GitHub then
  // creates the tag itself, on the last commit that it knows
  run('pnpm', 'exec', 'changelogen', '--release', '--no-github', ...(wanted ? ['-r', wanted] : []))
  // changelogen also ends with 0 after an error
  const { version } = manifest()
  if (read('git', 'rev-parse', 'HEAD~1') !== before || version === current || !isTagged(version)) {
    fail('changelogen did not make a commit and a tag.')
  }
  return version
}

const isTagged = version => read('git', 'tag', '--points-at', 'HEAD').split('\n').includes(`v${version}`)

function undo(before, tagsBefore) {
  for (const tag of read('git', 'tag').split('\n')) {
    if (tag && !tagsBefore.includes(tag)) run('git', 'tag', '--delete', tag)
  }
  // The tree was clean before, so these two files only have the changes of changelogen
  run('git', 'checkout', 'HEAD', '--', 'package.json', 'CHANGELOG.md')
  run('git', 'reset', '--quiet', '--keep', before)
}

function pack(name, version, folder) {
  run('pnpm', 'pack', '--pack-destination', folder)
  const [file, ...others] = readdirSync(folder).filter(entry => entry.endsWith('.tgz'))
  if (!file || others.length > 0) fail('"pnpm pack" did not make exactly one file.')
  const path = join(folder, file)
  const packed = JSON.parse(read('tar', '-xzOf', path, 'package/package.json'))
  if (packed.name !== name || packed.version !== version) fail(`The package has ${packed.name}@${packed.version} in it.`)
  // The package must be made of the commit that has the tag
  if (!isClean()) fail('Files changed while the package was built.')
  return { path, integrity: `sha512-${createHash('sha512').update(readFileSync(path)).digest('base64')}` }
}

function push(tag) {
  const remote = remoteRef(`refs/tags/${tag}`)
  if (remote && remote !== localTag(tag)) fail(`GitHub already has another tag ${tag}.`)
  if (remote) return console.log(`${tag} is already on GitHub.`)
  // Both or nothing
  run('git', 'push', '--atomic', 'origin', `HEAD:refs/heads/${BRANCH}`, `refs/tags/${tag}`)
}

/** After a failed push. Without an answer from GitHub it counts as pushed, so nothing is undone. */
function isOnGithub(tag) {
  try {
    return remoteRef(`refs/tags/${tag}`) !== undefined
  }
  catch {
    return true
  }
}

/** Reads everything back. npm needs a moment until a new version is visible. */
async function compare({ name, version, tag, repo, integrity }) {
  if (remoteRef(`refs/tags/${tag}`) !== localTag(tag)) fail(`The tag ${tag} on GitHub is not the local one.`)
  const release = githubRelease(repo, tag)
  if (!release || release.isDraft) fail(`${tag} is not a published release on GitHub.`)
  let onNpm
  for (let attempt = 0; attempt < 24 && !(onNpm = await published(name, version)); attempt++) {
    if (isInterrupted) fail('Stopped.')
    await sleep(Number(process.env.RELEASE_WAIT ?? 5000))
  }
  if (!onNpm) fail(`npm does not show ${name}@${version} yet. Look at it in a few minutes.`)
  if (integrity && onNpm.dist.integrity !== integrity) fail(`npm has another package as ${name}@${version} than the one that was built here.`)
  return release.url
}

async function main() {
  if (rest.length > 0 || (wanted && !VERSION.test(wanted))) fail('Usage: pnpm release [version] [--dry-run]')
  if (!isClean()) fail('There are changes that are not committed.')

  const { name, version: current, ...pkg } = manifest()
  const repo = repository(pkg)
  const before = read('git', 'rev-parse', 'HEAD')
  const tagsBefore = read('git', 'tag').split('\n')
  // A release that stopped after its commit and tag
  const isResumed = isTagged(current)

  await step('Is everything ready?')
  const found = problems(current)
  if (found.length > 0 && !dryRun) fail(found.join('\n'))
  for (const problem of found) console.log(`Would stop here: ${problem}`)

  const folder = mkdtempSync(join(tmpdir(), 'nuxt-stripe-release-'))
  let version = current
  let isPushed = isResumed
  let isBumped = false
  try {
    if (isResumed) {
      if (wanted && wanted !== current) fail(`v${current} is not finished. Run "pnpm release" without a version first.`)
      if (dryRun) return console.log(`v${current} already has its commit and tag, "pnpm release" continues with it.`)
      await step(`Continue with v${current}`)
    }
    else {
      for (const check of CHECKS) {
        await step(check)
        run('pnpm', 'run', check)
      }
      if (!isClean()) fail('Files changed during the checks.')
      await step('Version, changelog and tag')
      isBumped = true
      version = bump(before, current)
    }

    const tag = `v${version}`
    const npmBefore = await published(name, version)
    if (npmBefore && !isResumed) fail(`${name}@${version} is already on npm.`)

    let built
    if (!npmBefore) {
      await step('Build the package')
      built = pack(name, version, folder)
    }
    if (dryRun) {
      console.log(`\n${tag} would be released with this text:\n\n${changelog(version)}`)
      return
    }

    await step('Push the commit and the tag')
    try {
      push(tag)
      isPushed = true
    }
    catch (error) {
      isPushed ||= isOnGithub(tag)
      throw error
    }
    if (prepare) return console.log(`\nNow run the workflow "Release" on GitHub with the tag ${tag}. After it "pnpm release" makes the release on GitHub.`)

    await step('npm')
    if (npmBefore) console.log(`${name}@${version} is already on npm.`)
    else run('pnpm', 'publish', built.path, '--access', 'public', '--tag', version.includes('-') ? 'next' : 'latest', '--no-git-checks', '--ignore-scripts')

    await step('Release on GitHub')
    if (githubRelease(repo, tag)) console.log(`The release ${tag} already exists.`)
    else run('gh', 'release', 'create', tag, '--repo', repo, '--verify-tag', '--title', tag, '--notes', changelog(version), ...(version.includes('-') ? ['--prerelease'] : []))

    await step('Does everything belong together?')
    const url = await compare({ name, version, tag, repo, integrity: built?.integrity })
    console.log(`\n${tag} is released: same version, tag and package everywhere.\n${url}\nhttps://www.npmjs.com/package/${name}/v/${version}`)
  }
  catch (error) {
    if (isPushed) console.error(`\nThe release of v${version} is not finished. Fix the problem and run "pnpm release" again, it continues here.`)
    throw error
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
    if (isBumped && !isPushed) undo(before, tagsBefore)
  }
}

// With a listener Ctrl+C only ends the running program, so the commit and the tag can be undone
process.on('SIGINT', () => {
  isInterrupted = true
})

try {
  await main()
}
catch (error) {
  console.error(error instanceof ReleaseError ? `\n${error.message}` : error)
  process.exitCode = 1
}
