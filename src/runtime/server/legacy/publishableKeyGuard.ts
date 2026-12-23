import { useRuntimeConfig } from 'nitropack/runtime'
import { guardRuntimeConfig } from '../core'

export default (): void => guardRuntimeConfig(useRuntimeConfig())
