import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, dialog, net, safeStorage, shell } from 'electron'
import type { SecretCipher } from '../secrets/keyStore'
import type { ToolEnv } from '../tools/detect'

/**
 * Electron-backed pieces of the settings domain. Loaded lazily by
 * handlers/settings.ts (tests inject their own), so nothing here runs before
 * a settings command is used.
 */

/**
 * API key file. Lives in userData/secrets/, i.e. outside the data directory
 * (userData/data or data-dev), so backups of the data directory never include
 * it (design §3, §12). Unpackaged runs use a separate file.
 */
export function secretsFilePath(userDataPath: string, isPackaged: boolean): string {
  return path.join(userDataPath, 'secrets', isPackaged ? 'api-keys.json' : 'api-keys-dev.json')
}

/**
 * `safeStorage`: macOS keeps the encryption key in the Keychain, Windows uses
 * DPAPI (bound to the user's login). On Linux the "basic_text" backend is a
 * hard-coded password, which we treat as unavailable.
 */
export const safeStorageCipher: SecretCipher = {
  isAvailable() {
    if (!safeStorage.isEncryptionAvailable()) return false
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
      return false
    }
    return true
  },
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data)
}

/**
 * Model requests go through Chromium's network stack (`net.fetch`), so the
 * system proxy / PAC settings apply like in a browser (Node's fetch ignores
 * them). Supports AbortSignal, used for timeouts. Tests inject Node's fetch.
 */
export const electronFetch: typeof fetch = (input, init) =>
  net.fetch(input instanceof URL ? input.href : input, init)

export function electronToolEnv(): ToolEnv {
  return { platform: process.platform, env: process.env, homedir: os.homedir() }
}

export async function chooseFile(title: string): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options = { title, properties: ['openFile' as const] }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return res.canceled ? null : (res.filePaths[0] ?? null)
}

export async function openPath(dir: string): Promise<void> {
  const error = await shell.openPath(dir)
  if (error) throw new Error(`无法打开目录：${error}`)
}

export function electronPaths(): { userDataPath: string; isPackaged: boolean } {
  return { userDataPath: app.getPath('userData'), isPackaged: app.isPackaged }
}
