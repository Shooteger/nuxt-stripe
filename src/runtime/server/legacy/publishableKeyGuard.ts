import { useRuntimeConfig } from 'nitropack/runtime'
import { guardRuntimeConfig } from '../guard'

export default (): void => guardRuntimeConfig(useRuntimeConfig())
