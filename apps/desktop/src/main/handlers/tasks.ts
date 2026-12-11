import type { TasksIpc } from '../../shared/ipc/tasks'
import type { DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

/** Handlers of domain `tasks` (placeholder; T012 adds commands here). */
export function createTasksHandlers(_ctx: HandlerContext): DomainHandlers<keyof TasksIpc> {
  return {}
}
