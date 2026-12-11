import path from 'node:path'

/** Environment variable that overrides the data directory (always wins). */
export const DATA_DIR_ENV = 'MATHBANK_DATA_DIR'

/** Data directory name under Electron's userData path (packaged app). */
export const DATA_DIR_NAME = 'data'

/** Data directory name used when running unpackaged (npm run dev / smoke). */
export const DEV_DATA_DIR_NAME = 'data-dev'

export interface DataDirInput {
  /** Electron `app.getPath('userData')`, e.g. ~/Library/Application Support/MathBank. */
  userDataPath: string
  /** Electron `app.isPackaged`. */
  isPackaged: boolean
  env?: Readonly<Record<string, string | undefined>>
}

/**
 * Resolve the MathBank data directory (design §5). Only computes the path;
 * creating it is T011. Priority: MATHBANK_DATA_DIR > userData/data (packaged)
 * or userData/data-dev (development), so dev runs never touch real data.
 */
export function resolveDataDir({ userDataPath, isPackaged, env = process.env }: DataDirInput): string {
  const override = env[DATA_DIR_ENV]?.trim()
  if (override) return path.resolve(override)
  return path.join(userDataPath, isPackaged ? DATA_DIR_NAME : DEV_DATA_DIR_NAME)
}
