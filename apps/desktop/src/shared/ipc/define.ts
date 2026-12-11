/**
 * Helpers for declaring one IPC domain. No Node/Electron imports (renderer uses this too).
 */

/** Shape of one command in a contract: argument tuple + result type. */
export interface CommandSpec {
  args: readonly unknown[]
  result: unknown
}

/** A domain contract maps channel names ("<domain>:<action>") to command specs. */
export type DomainContract = { [channel: string]: CommandSpec }

type Missing<T, L extends readonly unknown[]> = Exclude<keyof T, L[number]>

/**
 * Declare the runtime channel list of a domain. Fails to compile if a channel
 * of the contract `T` is missing from the list or the list has unknown names.
 *
 *   export const APP_CHANNELS = defineChannels<AppIpc>()(['app:getInfo'])
 */
export function defineChannels<T>() {
  return <const L extends readonly (keyof T & string)[]>(
    list: L & ([Missing<T, L>] extends [never] ? unknown : { missingChannels: Missing<T, L> })
  ): L => list
}
