import { rm } from 'node:fs/promises'
import { startStripeMock } from '../utils/stripeMock'
import { buildApp, tmpDir } from './utils'

export default async function setup() {
  await rm(tmpDir, { recursive: true, force: true })

  // Prerendered pages call Stripe during the build, all others when the tests run
  const stripeApi = await startStripeMock({ status: 200, body: { object: 'balance', livemode: false } })
  process.env.E2E_STRIPE_PORT = String(stripeApi.options.port)
  const env = { NUXT_STRIPE_OPTIONS_PORT: process.env.E2E_STRIPE_PORT }

  const builds = await Promise.all([
    buildApp('build', 'hybrid', 'hybrid', env),
    buildApp('build', 'spa', 'spa', env),
    // A static site has no server that could read the environment later: it is applied here
    buildApp('generate', 'static', 'static', { ...env, NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fakeGenerate' }),
  ])
  for (const { code, log } of builds) {
    if (code !== 0) throw new Error(`nuxt exited with ${code}\n${log}`)
  }

  return () => stripeApi.close()
}
