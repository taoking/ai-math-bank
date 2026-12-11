import type { DbIpc } from '../../shared/ipc/db'
import type { DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

/** Handlers of domain `db` (placeholder; T011 adds commands here). */
export function createDbHandlers(_ctx: HandlerContext): DomainHandlers<keyof DbIpc> {
  return {}
}
