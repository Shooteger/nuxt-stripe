import { setupDevtoolsChannel } from '../devtools'
import { adapter } from './adapter'

export default (): void => setupDevtoolsChannel(adapter)
