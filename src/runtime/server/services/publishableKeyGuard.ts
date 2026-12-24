import { useRuntimeConfig } from 'nuxt/server'
import { guardRuntimeConfig } from '../guard'

// A plain function: `definePlugin` of Nitro is an identity function, and as a renderer plugin this
// file must not import from Nitro
export default (): void => guardRuntimeConfig(useRuntimeConfig())
