import fs from 'node:fs'
import path from 'node:path'
import { API_KEY_SLOTS, type ApiKeySlot, type ApiKeyState } from '../../shared/ipc/settings'

/**
 * Encrypts/decrypts secrets. In the app this is Electron `safeStorage`, whose
 * encryption key lives in the OS credential store (macOS Keychain item
 * "<app> Safe Storage"; Windows DPAPI bound to the user's login). Tests pass
 * their own implementation.
 */
export interface SecretCipher {
  /** False if the OS cannot encrypt right now (then keys are not saved at all). */
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  /** Throws if the data cannot be decrypted (other machine/user, keychain reset). */
  decrypt(data: Buffer): string
}

/** Thrown when keys cannot be saved securely; message is shown to the user. */
export class KeyStorageUnavailableError extends Error {
  override name = 'KeyStorageUnavailableError'
  constructor() {
    super('系统凭据库当前不可用，无法安全保存 API Key（未写入任何内容）')
  }
}

interface KeyFile {
  version: 1
  /** slot -> base64 ciphertext */
  keys: Partial<Record<ApiKeySlot, string>>
}

const MASK_DOTS = '••••••••'

/** Mask for display: last 4 characters only for keys long enough to hide the rest. */
export function maskKey(key: string): string {
  return key.length >= 12 ? `${MASK_DOTS}${key.slice(-4)}` : MASK_DOTS
}

/**
 * API keys (general, vision, image redraw), stored encrypted in one JSON file
 * outside the data directory, so backups of the data directory never contain
 * them (design §3, §12). Plain keys exist only in main-process memory; the
 * renderer gets `ApiKeyState` (mask) only.
 */
export class KeyStore {
  private cache: Partial<Record<ApiKeySlot, string>> | undefined
  private unreadable = new Set<ApiKeySlot>()

  constructor(
    private readonly file: string,
    private readonly cipher: SecretCipher
  ) {}

  isAvailable(): boolean {
    try {
      return this.cipher.isAvailable()
    } catch {
      return false
    }
  }

  /** Plain key for making requests (main process only), or null if unset/unreadable. */
  get(slot: ApiKeySlot): string | null {
    return this.load()[slot] ?? null
  }

  state(slot: ApiKeySlot): ApiKeyState {
    const key = this.get(slot)
    if (key !== null) return { status: 'set', masked: maskKey(key) }
    return { status: this.unreadable.has(slot) ? 'unreadable' : 'unset', masked: null }
  }

  states(): Record<ApiKeySlot, ApiKeyState> {
    return {
      general: this.state('general'),
      vision: this.state('vision'),
      imageEdit: this.state('imageEdit')
    }
  }

  /** All readable keys, for redacting error messages. */
  secrets(): string[] {
    return Object.values(this.load()).filter((v): v is string => typeof v === 'string')
  }

  /**
   * Apply changes: string = set, null = clear. Encrypts everything first and
   * writes once; throws `KeyStorageUnavailableError` without writing if the OS
   * cannot encrypt.
   */
  update(changes: Partial<Record<ApiKeySlot, string | null>>): void {
    const slots = API_KEY_SLOTS.filter((s) => changes[s] !== undefined)
    if (slots.length === 0) return
    const setsAny = slots.some((s) => typeof changes[s] === 'string')
    if (setsAny && !this.isAvailable()) throw new KeyStorageUnavailableError()

    const stored = this.readFile()
    const plain = { ...this.load() }
    for (const slot of slots) {
      const value = changes[slot]
      if (typeof value === 'string') {
        stored.keys[slot] = this.cipher.encrypt(value).toString('base64')
        plain[slot] = value
      } else {
        delete stored.keys[slot]
        delete plain[slot]
      }
      this.unreadable.delete(slot)
    }
    this.writeFile(stored)
    this.cache = plain
  }

  private load(): Partial<Record<ApiKeySlot, string>> {
    if (this.cache) return this.cache
    const stored = this.readFile()
    const plain: Partial<Record<ApiKeySlot, string>> = {}
    this.unreadable.clear()
    for (const slot of API_KEY_SLOTS) {
      const data = stored.keys[slot]
      if (typeof data !== 'string') continue
      try {
        plain[slot] = this.cipher.decrypt(Buffer.from(data, 'base64'))
      } catch {
        this.unreadable.add(slot)
      }
    }
    this.cache = plain
    return plain
  }

  private readFile(): KeyFile {
    let raw: string
    try {
      raw = fs.readFileSync(this.file, 'utf8')
    } catch {
      return { version: 1, keys: {} }
    }
    try {
      const parsed = JSON.parse(raw) as { keys?: unknown }
      const keys: KeyFile['keys'] = {}
      if (parsed.keys && typeof parsed.keys === 'object') {
        for (const slot of API_KEY_SLOTS) {
          const v = (parsed.keys as Record<string, unknown>)[slot]
          if (typeof v === 'string') keys[slot] = v
        }
      }
      return { version: 1, keys }
    } catch {
      // Corrupt file: treat as empty; the next save replaces it.
      return { version: 1, keys: {} }
    }
  }

  private writeFile(data: KeyFile): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
}

/** Replace every occurrence of the given secrets in `text` (error messages, logs). */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text
  for (const s of secrets) {
    if (s.length >= 4) out = out.split(s).join('***')
  }
  return out
}
