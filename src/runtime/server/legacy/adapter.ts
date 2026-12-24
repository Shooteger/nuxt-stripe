import { getRequestHeader, isError, readRawBody } from 'h3'
import type { H3Event } from 'h3'
import { useNitroApp, useRuntimeConfig } from 'nitropack/runtime'
import { logHookError } from '../adapter'
import type { ServerAdapter } from '../adapter'
import { callHookSync, concat, readStream } from '../core'
import type { Hooks } from '../core'

const hooks = () => useNitroApp().hooks as unknown as Hooks

// Where h3 looks for a body that the platform or a middleware has already read
function existingBody(event: H3Event): unknown {
  const req = event.node.req as unknown as Record<string | symbol, unknown>
  return event._requestBody || event.web?.request?.body || req[Symbol.for('h3RawBody')] || req.rawBody || req.body
}

function readNodeBody({ req }: H3Event['node'], maxBytes: number): Promise<Uint8Array | 'too-large' | undefined> {
  return new Promise((resolve) => {
    // Already read or closed, there would be no `end` event
    if (!req.readable) return resolve(undefined)
    const chunks: Uint8Array[] = []
    let size = 0
    const onData = (chunk: Uint8Array) => {
      size += chunk.byteLength
      if (size <= maxBytes) return chunks.push(chunk)
      req.off('data', onData).pause()
      resolve('too-large')
    }
    req.on('data', onData)
      .on('end', () => resolve(concat(chunks, size)))
      .on('error', () => resolve(undefined))
      .on('close', () => resolve(undefined))
  })
}

export const adapter: ServerAdapter<H3Event> = {
  config: event => useRuntimeConfig(event),
  async rawBody(event, maxBytes) {
    if (Number(getRequestHeader(event, 'content-length')) > maxBytes) return 'too-large'

    const existing = await existingBody(event)
    if (!existing) return readNodeBody(event.node, maxBytes)
    if (existing instanceof ReadableStream) return readStream(existing, maxBytes)
    const body = await readRawBody(event, false)
    return body && body.byteLength > maxBytes ? 'too-large' : body
  },
  header: (event, name) => getRequestHeader(event, name),
  method: event => event.method,
  path: event => event.path.split('?')[0]!,
  isHttpError: error => isError(error),
  callHookSync: (name, payload) => callHookSync(hooks(), name, payload),
  async callHook(name, payload) {
    try {
      await hooks().callHook(name, payload)
    }
    catch (error) {
      logHookError(name, error)
    }
  },
}
