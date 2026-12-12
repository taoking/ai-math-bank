import type { IpcHandlers } from '../ipc/register'
import { createAppHandlers } from './app'
import { createAssetsHandlers } from './assets'
import type { HandlerContext } from './context'
import { createDbHandlers } from './db'
import { createQuestionsHandlers } from './questions'
import { createSettingsHandlers } from './settings'
import { createTasksHandlers } from './tasks'
import { createWordHandlers } from './word'

/**
 * Combine all domain handlers. Composition only; the `IpcHandlers` return type
 * makes a missing command (or a missing domain) a compile error.
 */
export function createHandlers(ctx: HandlerContext): IpcHandlers {
  return {
    ...createAppHandlers(ctx),
    ...createDbHandlers(ctx),
    ...createTasksHandlers(ctx),
    ...createSettingsHandlers(ctx),
    ...createQuestionsHandlers(ctx),
    ...createAssetsHandlers(ctx),
    ...createWordHandlers(ctx)
  }
}
