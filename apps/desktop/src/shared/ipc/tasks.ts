import { defineChannels } from './define'

/**
 * Domain `tasks`: Persistent task queue (T012 fills this in).
 * Add commands as `'tasks:<action>': { args: [...]; result: ... }` and list them below.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- placeholder until T012
export interface TasksIpc {}

export const TASKS_CHANNELS = defineChannels<TasksIpc>()([])
