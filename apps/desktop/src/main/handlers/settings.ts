import type { SettingsIpc } from '../../shared/ipc/settings'
import type { DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

/** Handlers of domain `settings` (placeholder; T013 adds commands here). */
export function createSettingsHandlers(_ctx: HandlerContext): DomainHandlers<keyof SettingsIpc> {
  return {}
}
