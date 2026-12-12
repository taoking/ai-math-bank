/**
 * Typed IPC contract shared by main, preload and renderer: composition only.
 *
 * Each domain lives in its own file
 * exporting `<Domain>Ipc` (channel -> args/result) and `<DOMAIN>_CHANNELS`.
 * Adding a command normally touches only that domain's file here plus
 * `src/main/handlers/<domain>.ts`. A new domain adds one line to each list below.
 *
 * This folder must stay free of Node/Electron imports so the renderer can use it.
 */
import { APP_CHANNELS, type AppIpc } from './app'
import { ASSETS_CHANNELS, type AssetsIpc } from './assets'
import { DB_CHANNELS, type DbIpc } from './db'
import { QUESTIONS_CHANNELS, type QuestionsIpc } from './questions'
import { SETTINGS_CHANNELS, type SettingsIpc } from './settings'
import { TASKS_CHANNELS, type TasksIpc } from './tasks'
import { WORD_CHANNELS, type WordIpc, type WordPreflight } from './word'

export type { AppInfo } from './app'

export type IpcContract = AppIpc & DbIpc & TasksIpc & SettingsIpc & QuestionsIpc & AssetsIpc & WordIpc

export const IPC_CHANNELS = [
  ...APP_CHANNELS,
  ...DB_CHANNELS,
  ...TASKS_CHANNELS,
  ...SETTINGS_CHANNELS,
  ...QUESTIONS_CHANNELS,
  ...ASSETS_CHANNELS,
  ...WORD_CHANNELS
] as const

export type IpcChannel = keyof IpcContract & string
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['args']
export type IpcResult<C extends IpcChannel> = IpcContract[C]['result']

// Compile-time guard: every contract key must be in IPC_CHANNELS (i.e. a domain
// was added to IpcContract but its channel list was not spread above).
type MissingChannels = Exclude<IpcChannel, (typeof IPC_CHANNELS)[number]>
const allChannelsListed: [MissingChannels] extends [never] ? true : MissingChannels = true
void allChannelsListed

export function isIpcChannel(value: unknown): value is IpcChannel {
  return typeof value === 'string' && (IPC_CHANNELS as readonly string[]).includes(value)
}

/** API object exposed on `window.mathBank` by the preload script. */
export interface MathBankApi {
  dropWordFiles(files: readonly File[]): Promise<WordPreflight[]>
  invoke<C extends Exclude<IpcChannel, 'word:drop'>>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>>
}

/** Name of the global the preload exposes the API under. */
export const API_GLOBAL_NAME = 'mathBank'
