import { describe, expect, it } from 'vitest'
import { isPublishableKey } from '../../src/runtime/utils/keys'

describe('isPublishableKey', () => {
  it.each(['pk_test_51AbC', 'pk_live_51AbC', 'pk_test123', 'pk_from_runtime_config'])('accepts %j', (key) => {
    expect(isPublishableKey(key)).toBe(true)
  })

  it.each([
    '', 'pk_', 'pk', 'PK_live_abc', ' pk_live_abc', 'pk_live_abc ', 'pk_live_abc\n', '"pk_live_abc"', 'pk_live_abc,pk_live_def',
    'pk-live-abc', 'sk_live_abc', 'rk_test_abc', 'whsec_abc', 'postgres://shop:secret@db.example/shop', 'eyJhbGciOiJIUzI1NiJ9.e30.abc',
    undefined, null, 123, true, {}, ['pk_live_abc'],
  ])('refuses %j', (key) => {
    expect(isPublishableKey(key)).toBe(false)
  })
})
