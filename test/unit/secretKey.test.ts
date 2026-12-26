import { describe, expect, it } from 'vitest'
import { findSecret, isSecret } from '../../src/runtime/utils/secretKey'

describe('isSecret', () => {
  it.each([
    'sk_live_abc',
    'sk_test_abc',
    'rk_live_abc',
    'rk_test_abc',
    'sk_org_live_abc',
    'whsec_abc',
    ' sk_live_abc',
    'sk_live_abc\n',
    '\uFEFFsk_live_abc',
    'sk_anything',
  ])('finds a plain secret (%j)', (value) => {
    expect(isSecret(value)).toBe(true)
  })

  // What reaches the server when a value is pasted or passed on by a host
  it.each([
    ['single quotes, kept by docker run --env-file', '\'sk_live_abc\''],
    ['double quotes', '"sk_live_abc"'],
    ['backticks', '`sk_live_abc`'],
    ['an Authorization header', 'Bearer sk_live_abc'],
    ['the name of the variable', 'STRIPE_SECRET_KEY=sk_live_abc'],
    ['an export line', 'export STRIPE_SECRET_KEY=sk_live_abc'],
    ['a leading equals sign', '=sk_live_abc'],
    ['a zero width space', '\u200Bsk_live_abc'],
    ['a soft hyphen', '\u00ADsk_live_abc'],
    ['both keys with a space', 'pk_live_abc sk_live_abc'],
    ['both keys with a comma', 'pk_live_abc,sk_live_abc'],
    ['both keys on two lines', 'pk_live_abc\nsk_live_abc'],
    ['a restricted key in a URL', 'https://example.com/?key=rk_live_abc'],
    ['a signing secret in JSON', '{"secret":"whsec_abc"}'],
    ['upper case', 'SK_LIVE_ABC'],
  ])('finds a secret with other text around it (%s)', (_label, value) => {
    expect(isSecret(value)).toBe(true)
  })

  it.each([
    'pk_live_abc',
    'pk_test_abc',
    '',
    'sk',
    'sk_SK',
    'sk_vat',
    'at_vat',
    '/desk_paid',
    'https://example.com/risk_test_1.css',
    'task_live_view',
    'acct_123',
    undefined,
    null,
    42,
    true,
  ])('accepts %j', (value) => {
    expect(isSecret(value)).toBe(false)
  })
})

describe('findSecret', () => {
  it.each([
    ['publishableKey', { publishableKey: 'sk_live_abc' }],
    ['publishableKey', { publishableKey: '\'sk_live_abc\'' }],
    ['options.apiKey', { publishableKey: 'pk_live_abc', options: { apiKey: 'Bearer rk_live_abc' } }],
    ['accounts.1.key', { accounts: [{ key: 'pk_live_abc' }, { key: 'sk_live_abc' }] }],
    ['<property name>', { sk_live_abc: true }],
    ['options.<property name>', { publishableKey: 'pk_live_abc', options: { 'Bearer sk_live_abc': 'x' } }],
  ])('returns the path %s', (path, config) => {
    expect(findSecret(config)).toBe(path)
  })

  it('does not print a secret that is used as a property name', () => {
    expect(findSecret({ options: { sk_live_abc: { apiKey: 'sk_live_def' } } })).toBe('options.<property name>')
  })

  it.each([
    ['a publishable key', { publishableKey: 'pk_live_abc' }],
    ['Slovak locales, tax IDs and property names', { publishableKey: 'pk_live_abc', options: { locale: 'sk_SK' }, taxIdTypes: ['sk_vat'], sk_SK: 'Slovensko' }],
    ['an empty config', {}],
    ['nothing', undefined],
  ])('returns undefined for %s', (_label, config) => {
    expect(findSecret(config)).toBeUndefined()
  })
})
