import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { $fetch, setup } from '@nuxt/test-utils'
import type { NuxtConfig } from '@nuxt/schema'
import { createStripeMock } from '../src/test-utils'

describe('createStripeMock behind a built app', async () => {
  const mock = await createStripeMock()
  afterAll(() => mock.close())

  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
    nuxtConfig: { stripe: { server: { options: mock.options } } } as NuxtConfig,
  })

  it('answers the calls of the app and records them', async () => {
    mock.on('POST /v1/payment_intents', ({ params }) => ({
      body: { id: 'pi_1', object: 'payment_intent', client_secret: `pi_1_secret_${params.amount}` },
    }))

    expect(await $fetch('/api/create-payment-intent', { method: 'POST' })).toEqual({ clientSecret: 'pi_1_secret_2500', error: null })
    expect(mock.calls).toMatchObject([
      { method: 'POST', path: '/v1/payment_intents', account: undefined, params: { currency: 'eur', automatic_payment_methods: { enabled: 'true' } } },
    ])
  })
})
