#!/usr/bin/env node
// Used by .github/workflows/release.yml before anything is published. Fails when the tag does not
// belong to the checked out version, when that version is already on npm (e.g. published with
// `pnpm release`), or when a prerelease would become `latest`.
import { readFile } from 'node:fs/promises'

const { TAG, DIST_TAG = 'latest' } = process.env
const { name, version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

function fail(message) {
  console.error(message)
  process.exit(1)
}

if (TAG !== `v${version}`) fail(`The tag is ${JSON.stringify(TAG)}, but package.json has version ${version}.`)
if (version.includes('-') && DIST_TAG === 'latest') fail(`${version} is a prerelease, publish it with the dist-tag "next".`)

const registry = process.env.NPM_REGISTRY ?? 'https://registry.npmjs.org'
const response = await fetch(`${registry}/${name.replace('/', '%2F')}/${version}`)
if (response.ok) fail(`${name}@${version} is already on npm.`)
// Anything but "not found" says nothing about the version
if (response.status !== 404) fail(`The npm registry answered ${response.status}, cannot tell whether ${version} is published.`)

console.log(`${name}@${version} can be published as "${DIST_TAG}".`)
