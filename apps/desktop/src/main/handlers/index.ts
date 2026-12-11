import type { IpcHandlers } from '../ipc/register'
import { createAppHandlers } from './app'
import type { HandlerContext } from './context'
import { createDbHandlers } from './db'
import { createSettingsHandlers } from './settings'
import { createTasksHandlers } from './tasks'

/**
 * Combine all domain handlers. Composition only; the `IpcHandlers` return type
 * makes a missing command (or a missing domain) a compile error.
 */
export function createHandlers(ctx: HandlerContext): IpcHandlers {
  return {
    ...createAppHandlers(ctx),
    ...createDbHandlers(ctx),
    ...createTasksHandlers(ctx),
    ...createSettingsHandlers(ctx)
  }
}
