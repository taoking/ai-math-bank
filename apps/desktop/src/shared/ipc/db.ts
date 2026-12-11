import { defineChannels } from './define'

/**
 * Domain `db`: Database (T011 fills this in).
 * Add commands as `'db:<action>': { args: [...]; result: ... }` and list them below.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- placeholder until T011
export interface DbIpc {}

export const DB_CHANNELS = defineChannels<DbIpc>()([])
