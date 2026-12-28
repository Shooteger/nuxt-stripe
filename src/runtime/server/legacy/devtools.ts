import { setupDevtoolsChannel } from '../devtools'
import { adapter } from './adapter'

export default (): void => {
  void setupDevtoolsChannel(adapter)
}
