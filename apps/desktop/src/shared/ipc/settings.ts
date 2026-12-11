import { defineChannels } from './define'

/**
 * Domain `settings`: Settings, API key, model adapter, external tools (T013 fills this in).
 * Add commands as `'settings:<action>': { args: [...]; result: ... }` and list them below.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- placeholder until T013
export interface SettingsIpc {}

export const SETTINGS_CHANNELS = defineChannels<SettingsIpc>()([])
