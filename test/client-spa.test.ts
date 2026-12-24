import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { setup } from '@nuxt/test-utils'
import { openPage } from './utils/clientPage'

describe('client in an app with ssr: false', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/client', import.meta.url)),
    browser: true,
    nuxtConfig: { ssr: false },
  })

  it('mounts the element and pays', async () => {
    const { page, problems, waitForStatus } = await openPage('/ssr-form')
    await waitForStatus('ready')
    await page.click('#pay')
    await page.locator('#result', { hasText: 'succeeded' }).waitFor()
    expect(problems).toEqual([])
  })
})
