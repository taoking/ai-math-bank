import type { AppIpc } from '../../shared/ipc/app'
import { noArgs, type DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

export function createAppHandlers(ctx: HandlerContext): DomainHandlers<keyof AppIpc> {
  return {
    'app:getInfo': {
      parseArgs: noArgs,
      handle: () => ({ version: ctx.appVersion, platform: ctx.platform, dataDir: ctx.dataDir })
    }
  }
}
