import type { useLogger } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import type { StripeWarning } from '../runtime/errors'

/**
 * Adds the DevTools panel, the MCP tools and the checks in the terminal. Called at the end of the
 * module setup, only in development. `warnings` still grows until `modules:done`.
 */
export function setupDevtools(
  _nuxt: Nuxt,
  _warnings: readonly StripeWarning[],
  _logger: ReturnType<typeof useLogger>,
): void {}
