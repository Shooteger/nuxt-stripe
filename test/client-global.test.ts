import { fileURLToPath } from 'node:url'
import type { NuxtConfig } from '@nuxt/schema'
import { describe, expect, it } from 'vitest'
import { setup } from '@nuxt/test-utils'
import { openPage } from './utils/clientPage'

describe('client with load: global and without fraud signals', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/client', import.meta.url)),
    browser: true,
    nuxtConfig: { stripe: { client: { load: 'global', advancedFraudSignals: false } } } as NuxtConfig,
  })

  it('loads the script on a page that does not use Stripe', async () => {
    const { page, requests, problems } = await openPage('/empty-page')
    await page.waitForFunction(() => '__stripeCalls' in window)
    expect(requests).toEqual([expect.stringMatching(/\?advancedFraudSignals=false$/)])
    expect(problems).toEqual([])
  })

  it('hydrates without warnings although Stripe.js is loading before', async () => {
    const { requests, problems, waitForStatus } = await openPage('/client-status')
    await waitForStatus('ready')
    expect(requests).toHaveLength(1)
    expect(problems).toEqual([])
  })
})
