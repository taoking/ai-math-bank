import { defineChannels } from './define'

/** Domain `app`: application-level information. */

export interface AppInfo {
  /** Application version from package.json. */
  version: string
  /** `process.platform` of the main process, e.g. "darwin" or "win32". */
  platform: string
  /** Absolute path of the MathBank data directory (not necessarily created yet). */
  dataDir: string
}

export interface AppIpc {
  'app:getInfo': { args: []; result: AppInfo }
}

export const APP_CHANNELS = defineChannels<AppIpc>()(['app:getInfo'])
