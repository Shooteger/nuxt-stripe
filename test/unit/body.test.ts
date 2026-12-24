import { EventEmitter } from 'node:events'
import type { H3Event } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import { readStream } from '../../src/runtime/server/core'
import { adapter } from '../../src/runtime/server/legacy/adapter'

vi.mock('nitropack/runtime', async () => (await import('../utils/serverRuntime')).nitropackRuntime)

const read = {
  'a web stream': (chunks: Iterable<Uint8Array>, maxBytes: number) => {
    const iterator = chunks[Symbol.iterator]()
    return readStream(new ReadableStream<Uint8Array>({
      pull(controller) {
        const { done, value } = iterator.next()
        if (done) controller.close()
        else controller.enqueue(value)
      },
    }, { highWaterMark: 0 }), maxBytes)
  },
  'a request of Node.js': (chunks: Iterable<Uint8Array>, maxBytes: number) => {
    const req = Object.assign(new EventEmitter(), { readable: true, headers: {}, pause() {} })
    const body = adapter.rawBody({ node: { req } } as unknown as H3Event, maxBytes)
    setTimeout(() => {
      for (const chunk of chunks) req.emit('data', chunk)
      req.emit('end')
    })
    return body
  },
}

describe.each(Object.entries(read))('the body of %s', (_name, read) => {
  // Two million chunks of one byte need 200 times the memory of their content
  it('is copied out of its chunks', async () => {
    const size = 200_000
    const chunk = new Uint8Array(1)
    const chunks = function* () {
      for (let i = 0; i < size; i++) {
        chunk[0] = i % 251
        yield chunk
      }
    }

    const body = await read(chunks(), size) as Uint8Array
    // Not toEqual(): it would print every byte that differs
    expect(body.length).toBe(size)
    expect(body.every((byte, i) => byte === i % 251)).toBe(true)
    expect(await read(chunks(), size - 1)).toBe('too-large')
  })

  it('can be one large chunk', async () => {
    const body = await read([new Uint8Array(300_000).fill(7)], 300_000) as Uint8Array
    expect(body.length).toBe(300_000)
    expect(body.at(-1)).toBe(7)
  })
})
