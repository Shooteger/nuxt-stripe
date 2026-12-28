#!/usr/bin/env node
// One command for a whole release: `pnpm release`
//
//   checks -> version, changelog, commit, tag -> package -> push -> npm -> GitHub release -> compare
//
// - All of it happens in a temporary clone, so you can go on working, and a release that stops
//   before the push leaves nothing behind. Your own `main` only gets the finished commit at the end.
// - After the push run the same command again: the version on GitHub that is not on npm yet, or has
//   no release yet, is finished first. The push comes before npm, because a version on npm can not be
//   taken back.
//
//   pnpm release              the version comes from the commits
//   pnpm release 4.0.0        this version
//   pnpm release --dry-run    everything up to the package
//   pnpm release:prepare      stops after the push, for the workflow "Release" on GitHub
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const BRANCH = 'main'
const CHECKS = ['lint', 'test', 'test:types', 'test:e2e']
// Without leading zeros and empty parts: npm refuses them, but only after the push
const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-(?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*))*)?$/i
const registry = process.env.NPM_REGISTRY ?? 'https://registry.npmjs.org'
const root = process.cwd()

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const prepare = args.includes('--prepare')
const [wanted, ...rest] = args.filter(arg => arg !== '--dry-run' && arg !== '--prepare')

let isInterrupted = false

class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message)
}

/** Lets a signal arrive that the last program did not end with an error */
async function stopIfInterrupted(milliseconds = 1) {
  await sleep(milliseconds)
  if (isInterrupted) fail('Stopped.')
}

async function step(text) {
  await stopIfInterrupted()
  console.log(`\n> ${text}`)
}

/** Runs a program without a shell */
function spawn(command, params, options) {
  const result = spawnSync(command, params, { encoding: 'utf8', ...options })
  if (result.error) fail(`${command} did not start: ${result.error.message}`)
  return result
}

/** Shows the output */
function run(command, ...params) {
  const { status } = spawn(command, params, { stdio: 'inherit' })
  if (status !== 0) fail(`"${command} ${params.join(' ')}" failed.`)
}

/** Returns the output */
function read(command, ...params) {
  const { status, stdout, stderr } = spawn(command, params)
  if (status !== 0) fail(`"${command} ${params.join(' ')}" failed.\n${stderr}`)
  return stdout.trim()
}

const works = (command, ...params) => spawn(command, params, { stdio: 'ignore' }).status === 0
const commitOf = ref => read('git', 'rev-parse', `${ref}^{commit}`)
const remoteTag = tag => read('git', 'ls-remote', 'origin', `refs/tags/${tag}`).split(/\s/)[0]
const isClean = () => read('git', 'status', '--porcelain') === ''
const isPrerelease = version => version.includes('-')
const manifest = ref => JSON.parse(read('git', 'show', `${ref}:package.json`))

/** `owner/name` of the GitHub repository */
function repository({ repository: { url } }) {
  const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)
  return match ? match[1] : fail(`${url} is no repository on GitHub.`)
}

function isHigher(a, b) {
  const [x, y] = [a, b].map(version => version.split('-')[0].split('.').map(Number))
  const index = x.findIndex((part, i) => part !== y[i])
  // 4.0.0-rc.1 comes before 4.0.0
  return index === -1 ? isPrerelease(b) && a !== b : x[index] > y[index]
}

/** What npm knows about the version, or undefined */
async function onNpm(name, version) {
  const response = await fetch(`${registry}/${name.replace('/', '%2F')}/${version}`, { cache: 'no-store' })
  if (response.status === 404) return undefined
  // Anything but "not found" says nothing about the version
  if (!response.ok) fail(`The npm registry answered ${response.status}, cannot tell whether ${version} is published.`)
  return response.json()
}

/** The release on GitHub, or undefined */
function onGithub(repo, tag) {
  const { status, stdout, stderr } = spawn('gh', ['release', 'view', tag, '--repo', repo, '--json', 'isDraft,url'])
  if (status === 0) return JSON.parse(stdout)
  if (/release not found/i.test(stderr)) return undefined
  return fail(`GitHub did not say whether the release ${tag} exists.\n${stderr}`)
}

/** Whether the last release stopped after its push. Versions from before this script do not count. */
async function isUnfinished(name, version, repo) {
  const tag = `v${version}`
  if (!remoteTag(tag)) return false
  run('git', 'fetch', '--quiet', 'origin', `refs/tags/${tag}`)
  if (!works('git', 'cat-file', '-e', 'FETCH_HEAD:scripts/release.mjs')) return false
  return !await onNpm(name, version) || (!prepare && !onGithub(repo, tag))
}

/** Everything that would stop a new release later */
function problems(current) {
  const found = []
  const branch = read('git', 'branch', '--show-current')
  if (branch !== BRANCH) found.push(`You are on "${branch}", releases are made from "${BRANCH}".`)
  if (!isClean()) found.push('There are changes that are not committed.')
  if (!works('git', 'merge-base', '--is-ancestor', `origin/${BRANCH}`, 'HEAD')) {
    found.push(`GitHub has commits on "${BRANCH}" that you do not have. Run "git pull".`)
  }
  if (wanted && !isHigher(wanted, current)) found.push(`${wanted} is not higher than the current version ${current}.`)
  return found
}

/** Goes to a clean clone. From here on nothing touches your own folder. */
function clone(folder, ref) {
  const url = read('git', 'remote', 'get-url', '--push', 'origin')
  const [name, email] = ['user.name', 'user.email'].map(key => read('git', 'config', key))
  const commit = commitOf(ref)
  const directory = join(folder, 'repo')
  run('git', 'clone', '--quiet', '--no-checkout', root, directory)
  process.chdir(directory)
  run('git', 'remote', 'set-url', 'origin', url)
  run('git', 'config', 'user.name', name)
  run('git', 'config', 'user.email', email)
  run('git', 'checkout', '--quiet', '-B', BRANCH, commit)
  run('pnpm', 'install', '--frozen-lockfile')
}

/** Version, changelog, commit and tag. Returns the new version. */
function bump() {
  const before = commitOf('HEAD')
  // `--no-github`: changelogen makes the release on GitHub before the tag is there, and GitHub then
  // creates the tag itself, on the last commit that it knows
  run('pnpm', 'exec', 'changelogen', '--release', '--no-github', ...(wanted ? ['-r', wanted] : []))
  const { version } = manifest('HEAD')
  // changelogen also ends with 0 after an error
  if (commitOf('HEAD~1') !== before || !works('git', 'rev-parse', '--verify', `refs/tags/v${version}`) || commitOf(`v${version}`) !== commitOf('HEAD')) {
    fail('changelogen did not make a commit and a tag.')
  }
  return version
}

/** Builds the file that goes to npm */
function pack(name, version, folder) {
  const destination = join(folder, 'package')
  mkdirSync(destination)
  run('pnpm', 'pack', '--pack-destination', destination)
  const [file, ...others] = readdirSync(destination)
  if (!file || others.length > 0) fail('"pnpm pack" did not make exactly one file.')
  const path = join(destination, file)
  const packed = JSON.parse(read('tar', '-xzOf', path, 'package/package.json'))
  if (packed.name !== name || packed.version !== version) fail(`The package has ${packed.name}@${packed.version} in it.`)
  // The package must be made of the commit that has the tag
  if (!isClean()) fail('The build changed files of the repository.')
  return { path, integrity: `sha512-${createHash('sha512').update(readFileSync(path)).digest('base64')}` }
}

/** The part of the changelog about one version, without its heading */
function changelog(version) {
  const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n')
  const start = lines.indexOf(`## v${version}`)
  if (start === -1) fail(`CHANGELOG.md has no entry for v${version}.`)
  const end = lines.findIndex((line, index) => index > start && /^## v\d/.test(line))
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim()
}

/** npm and GitHub. Skips what is already there. */
async function publish({ name, version, repo, folder, built }) {
  const tag = `v${version}`

  await step('npm')
  if (!built && await onNpm(name, version)) {
    console.log(`${name}@${version} is already on npm.`)
  }
  else {
    built ??= pack(name, version, folder)
    run('pnpm', 'publish', built.path, '--access', 'public', '--tag', isPrerelease(version) ? 'next' : 'latest', '--no-git-checks', '--ignore-scripts')
  }

  await step('Release on GitHub')
  if (onGithub(repo, tag)) console.log(`The release ${tag} already exists.`)
  else run('gh', 'release', 'create', tag, '--repo', repo, '--verify-tag', '--title', tag, '--notes', changelog(version), ...(isPrerelease(version) ? ['--prerelease'] : []))

  await step('Does everything belong together?')
  if (remoteTag(tag) !== read('git', 'rev-parse', `refs/tags/${tag}`)) fail(`The tag ${tag} on GitHub is not the one of this release.`)
  const release = onGithub(repo, tag)
  if (!release || release.isDraft) fail(`${tag} is not a published release on GitHub.`)
  let npm
  // npm needs a moment until a new version is visible
  for (let attempt = 0; attempt < 24 && !(npm = await onNpm(name, version)); attempt++) {
    await stopIfInterrupted(Number(process.env.RELEASE_WAIT ?? 5000))
  }
  if (!npm) fail(`npm does not show ${name}@${version} yet. Look at it in a few minutes.`)
  if (built && npm.dist.integrity !== built.integrity) fail(`npm has another package as ${name}@${version} than the one that was built here.`)
  console.log(`\n${tag} is released, with the same version and tag everywhere.\n${release.url}\nhttps://www.npmjs.com/package/${name}/v/${version}`)
}

/** Brings the commit and the tag of the release to your own folder, when that is possible without a merge */
function update() {
  process.chdir(root)
  const isUpdated = works('git', 'fetch', '--quiet', '--tags', 'origin', BRANCH)
    && read('git', 'branch', '--show-current') === BRANCH
    && works('git', 'merge', '--quiet', '--ff-only', `origin/${BRANCH}`)
  if (!isUpdated) console.log('\nThe release commit is on GitHub, but not in your folder yet. Run "git pull".')
}

const afterPrepare = tag => console.log(`\nNow run the workflow "Release" on GitHub with the tag ${tag}. When it is done, "pnpm release" makes the release on GitHub. Before that it would publish to npm from here, without provenance.`)

async function main(folder) {
  if (rest.length > 0 || (wanted && !VERSION.test(wanted))) fail('Usage: pnpm release [version] [--dry-run]')

  await step('Is everything ready?')
  run('git', 'fetch', '--quiet', 'origin', `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`)
  const { name, version: last, ...pkg } = manifest(`origin/${BRANCH}`)
  const repo = repository(pkg)
  const logins = []
  if (!prepare) {
    if (!works('pnpm', 'whoami')) logins.push('You are not logged in to npm. Run "pnpm login".')
    if (!works('gh', 'auth', 'status', '--hostname', 'github.com')) logins.push('You are not logged in to GitHub. Run "gh auth login".')
    if (logins.length > 0 && !dryRun) fail(logins.join('\n'))
  }

  // Another version than the unfinished one is the way to skip it
  if ((!wanted || wanted === last) && logins.length === 0 && await isUnfinished(name, last, repo)) {
    const tag = `v${last}`
    if (dryRun) return console.log(`${tag} is on GitHub, but not finished. "pnpm release" finishes it first.`)
    if (prepare) return afterPrepare(tag)
    await step(`Finish ${tag}`)
    clone(folder, 'FETCH_HEAD')
    run('git', 'fetch', '--quiet', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`)
    await publish({ name, version: last, repo, folder })
    return update()
  }

  const found = [...logins, ...problems(manifest('HEAD').version)]
  if (found.length > 0 && !dryRun) fail(found.join('\n'))
  for (const problem of found) console.log(`Would stop here: ${problem}`)
  if (works('git', 'rev-parse', '--verify', `refs/tags/v${last}`) && commitOf(`v${last}`) === commitOf('HEAD')) {
    return console.log(`There are no commits after v${last}, nothing to release.`)
  }

  clone(folder, 'HEAD')
  for (const check of CHECKS) {
    await step(check)
    run('pnpm', 'run', check)
  }
  if (!isClean()) fail('The checks changed files of the repository.')

  await step('Version, changelog and tag')
  const version = bump()
  const tag = `v${version}`
  if (await onNpm(name, version)) fail(`${name}@${version} is already on npm.`)

  await step('Build the package')
  const built = pack(name, version, folder)
  if (dryRun) return console.log(`\n${tag} would be released with this text:\n\n${changelog(version)}`)

  await step('Push the commit and the tag')
  // Both or nothing. GitHub refuses it when somebody pushed in the meantime or has this tag.
  run('git', 'push', '--atomic', 'origin', `HEAD:refs/heads/${BRANCH}`, `refs/tags/${tag}`)
  try {
    if (prepare) return afterPrepare(tag)
    await publish({ name, version, repo, folder, built })
  }
  catch (error) {
    console.error(`\n${tag} is on GitHub, but not finished. Fix the problem and run "pnpm release" again, it continues here.`)
    throw error
  }
  finally {
    update()
  }
}

// Ctrl+C, a second Ctrl+C with pnpm, and a closed terminal: the running program ends, and the
// temporary folder is removed
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    isInterrupted = true
  })
}

const folder = mkdtempSync(join(tmpdir(), 'nuxt-stripe-release-'))
try {
  await main(folder)
}
catch (error) {
  console.error(error instanceof ReleaseError ? `\n${error.message}` : error)
  process.exitCode = 1
}
finally {
  process.chdir(root)
  rmSync(folder, { recursive: true, force: true })
}
