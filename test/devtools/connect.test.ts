import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConnect, LINK_PATH } from '../../src/devtools/connect'
import { createState } from '../../src/devtools/state'

const URL = 'https://connect.stripe.com/setup/e/acct_1/secret'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function start({ expiresIn = 300_000 } = {}) {
  const state = createState(() => {})
  state.addAccounts([{ id: 'acct_1', api: 'v1', state: { status: 'restricted', charges: false, payouts: false, requirements: [] } }])
  const request = vi.fn(async (_question: object): Promise<object> => ({ link: { url: URL, expiresAt: Date.now() + expiresIn } }))
  const connect = createConnect({ state, actions: { request: request as never }, appUrl: () => 'http://localhost:3000/', onChange: () => {} })

  function open(url: string | undefined, { method = 'GET', headers = { 'sec-fetch-dest': 'document' } }: { method?: string, headers?: Record<string, string> } = {}) {
    let answer = { status: 0, headers: {} as Record<string, string> }
    const res = { writeHead: (status: number, headers: Record<string, string>) => (answer = { status, headers }, res), end: () => res }
    connect.openLink({ url: url?.replace(LINK_PATH, ''), method, headers }, res as never)
    return answer
  }
  return { state, request, connect, open }
}

describe('onboarding link', () => {
  it('is a local path for the panel, and opens once', async () => {
    const { request, connect, open } = start()
    await connect.createLink('acct_1')
    const path = connect.linkOf('acct_1')

    expect(request).toHaveBeenCalledWith({ kind: 'onboarding', account: 'acct_1', url: 'http://localhost:3000/' })
    expect(path).toMatch(/^\/__nuxt-stripe\/onboarding\/[\w-]{36}$/)
    expect(open(path)).toMatchObject({ status: 302, headers: { 'location': URL, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
    expect(connect.linkOf('acct_1')).toBeUndefined()
    expect(open(path).status).toBe(404)
  })

  it('does not open for a script or a prefetch, and stays for the person', async () => {
    const { connect, open } = start()
    await connect.createLink('acct_1')
    const path = connect.linkOf('acct_1')

    expect(open(path, { headers: {} })).toMatchObject({ status: 404 })
    expect(open(path, { headers: { 'sec-fetch-dest': 'empty' } })).toMatchObject({ status: 404 })
    expect(open(path, { method: 'POST' })).toMatchObject({ status: 404 })
    expect(open(path).status).toBe(302)
  })

  it.each([
    ['when Stripe says so', 60_000, 60_000],
    ['after five minutes', 3_600_000, 300_000],
  ])('is gone %s', async (_, expiresIn, after) => {
    const { connect, open } = start({ expiresIn })
    await connect.createLink('acct_1')
    const path = connect.linkOf('acct_1')
    vi.advanceTimersByTime(after - 1)
    expect(connect.linkOf('acct_1')).toBe(path)
    vi.advanceTimersByTime(1)

    expect(connect.linkOf('acct_1')).toBeUndefined()
    expect(open(path).status).toBe(404)
  })

  it('is replaced by a new one', async () => {
    const { connect, open } = start()
    await connect.createLink('acct_1')
    const first = connect.linkOf('acct_1')
    await connect.createLink('acct_1')

    expect(open(first).status).toBe(404)
    expect(open(connect.linkOf('acct_1')).status).toBe(302)
  })
})

describe('a click', () => {
  it('asks Stripe once, also when it is a double click', async () => {
    const { request, connect } = start()
    request.mockResolvedValue({ accounts: [{ id: 'acct_2', api: 'v2' }] })
    await Promise.all([connect.loadAccounts('v2'), connect.loadAccounts('v2')])

    expect(request).toHaveBeenCalledTimes(1)
    expect(connect.busy.size).toBe(0)
  })

  it.each([
    ['an account that is not in the list', 'loadAccount', 'acct_9'],
    ['an account that is not in the list', 'createLink', 'acct_9'],
    ['another API', 'loadAccounts', 'v3'],
  ] as const)('does not ask Stripe for %s (%s)', async (_, action, input) => {
    const { request, connect } = start()
    await connect[action](input)

    expect(connect.error).toBeDefined()
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    ['of the v2 API', { api: 'v2', state: { status: 'restricted', charges: false, payouts: false, requirements: [] } }],
    ['that needs nothing', { api: 'v1', state: { status: 'verified', charges: true, payouts: true, requirements: [] } }],
    ['with an unknown state', { api: 'v1' }],
  ] as const)('creates no onboarding link for an account %s', async (_, account) => {
    const { state, request, connect } = start()
    state.addAccounts([{ id: 'acct_2', ...account } as never])
    await connect.createLink('acct_2')

    expect(connect.error!.text).toContain('needs no onboarding link')
    expect(request).not.toHaveBeenCalled()
  })

  it('shows an error until the next click', async () => {
    const { request, connect } = start()
    request.mockRejectedValueOnce(new Error('No such account for sk_test_abcdefghijkl'))
    await connect.loadAccount('acct_1')
    expect(connect.error).toEqual({ name: 'account acct_1', text: 'No such account for sk_***' })

    request.mockResolvedValue({ accounts: [] })
    await connect.loadAccount('acct_1')
    expect(connect.error).toBeUndefined()
  })
})
