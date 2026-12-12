import type {
  LlmCallRecord,
  LlmConfig,
  LlmSaveInput,
  LlmSettingsView,
  LlmStatus,
  LlmTestResult,
  PdfEngine,
  ThemeName,
  ToolCheck,
  ToolId,
  ToolInfo
} from '../../shared/ipc/settings'
import { TOOL_IDS } from '../../shared/ipc/settings'
import { withTransaction, type Database } from '../db'
import { LlmCallLog } from '../llm/callLog'
import type { ChatTransport } from '../llm/client'
import { LlmService, resolveKey } from '../llm/service'
import type { KeyStore } from '../secrets/keyStore'
import { detectTool, TOOL_SPECS, type ToolEnv } from '../tools/detect'
import { SETTING_KEYS, SettingsStore } from './store'
import { isPdfEngine, isThemeName, normalizeLlmConfig } from './validate'

export const DEFAULT_THEME: ThemeName = 'light'
export const DEFAULT_PDF_ENGINE: PdfEngine = 'mineru'

export interface SettingsServiceDeps {
  db: Database
  dataDir: string
  keyStore: KeyStore
  toolEnv: ToolEnv
  transport?: ChatTransport
  /** Native "open file" dialog; resolves null when cancelled. */
  chooseFile?: (title: string) => Promise<string | null>
  /** Open a folder in Finder / Explorer; rejects with a message on failure. */
  openPath?: (dir: string) => Promise<void>
}

function isToolCheck(v: unknown): v is ToolCheck {
  return (
    typeof v === 'object' &&
    v !== null &&
    ['ok', 'not_found', 'error'].includes((v as ToolCheck).status) &&
    typeof (v as ToolCheck).checkedAt === 'string'
  )
}

/**
 * Settings backend (design §6.2, P10): non-sensitive settings in the database,
 * API keys in the KeyStore, model "test connection", external tools.
 */
export class SettingsService {
  readonly store: SettingsStore
  readonly callLog: LlmCallLog
  readonly llm: LlmService

  constructor(private readonly deps: SettingsServiceDeps) {
    this.store = new SettingsStore(deps.db)
    this.callLog = new LlmCallLog(deps.db)
    this.llm = new LlmService({
      getConfig: () => this.llmConfig(),
      keys: deps.keyStore,
      callLog: this.callLog,
      transport: deps.transport
    })
  }

  // --- model service ------------------------------------------------------

  llmConfig(): LlmConfig {
    return normalizeLlmConfig(this.store.get(SETTING_KEYS.llmConfig))
  }

  getLlm(): LlmSettingsView {
    return {
      config: this.llmConfig(),
      keys: this.deps.keyStore.states(),
      keyStorageAvailable: this.deps.keyStore.isAvailable(),
      status: this.llmStatus()
    }
  }

  /** Keys first (may throw without writing anything), then config. */
  saveLlm(input: LlmSaveInput): LlmSettingsView {
    const before = this.llmConfig()
    const next: LlmConfig = { ...before, ...input.config }
    const keyChanges = input.keys ?? {}
    const keysChanged = Object.values(keyChanges).some((v) => v !== undefined)
    if (keysChanged) this.deps.keyStore.update(keyChanges)
    const configChanged = JSON.stringify(before) !== JSON.stringify(next)
    if (configChanged) this.store.set(SETTING_KEYS.llmConfig, next)
    if (configChanged || keysChanged) this.store.delete(SETTING_KEYS.llmLastTest)
    return this.getLlm()
  }

  async testLlm(): Promise<LlmTestResult> {
    const result = await this.llm.testConnection()
    this.store.set(SETTING_KEYS.llmLastTest, result)
    return result
  }

  listLlmCalls(limit: number): LlmCallRecord[] {
    return this.callLog.list(limit)
  }

  llmStatus(): LlmStatus {
    const status = this.coreLlmStatus()
    // Image redraw is not used in S1, so it does not change the state; but an
    // unreadable key must not silently fall back to the general one later.
    const imageEdit = resolveKey(this.deps.keyStore, 'imageEdit')
    return imageEdit.problem ? { ...status, message: `${status.message}（${imageEdit.problem}）` } : status
  }

  private coreLlmStatus(): LlmStatus {
    const text = this.llm.resolve('text')
    const vision = this.llm.resolve('vision')
    const lastTest = this.lastTest()
    if (this.deps.keyStore.state('general').status === 'unreadable') {
      return { state: 'unconfigured', message: 'API Key 无法读取（可能换了电脑或系统账户），请重新填写', lastTest }
    }
    const problems = [...new Set([...text.problems, ...vision.problems])]
    if (problems.length > 0) {
      return { state: 'unconfigured', message: problems.join('；'), lastTest }
    }
    const missing = [...new Set([...text.missing, ...vision.missing])]
    if (missing.length > 0) {
      return { state: 'unconfigured', message: `未配置：缺少${missing.join('、')}`, lastTest }
    }
    if (!lastTest) return { state: 'untested', message: '已配置，未测试连接', lastTest }
    if (lastTest.text.ok && lastTest.vision.ok) {
      return { state: 'ready', message: '已就绪（文本 + 视觉）', lastTest }
    }
    const reasons = [
      lastTest.text.ok ? null : `文本模型：${lastTest.text.message}`,
      lastTest.vision.ok ? null : `视觉模型：${lastTest.vision.message}`
    ].filter((r): r is string => r !== null)
    return { state: 'failed', message: `上次测试失败。${reasons.join('；')}`, lastTest }
  }

  private lastTest(): LlmTestResult | null {
    const v = this.store.get(SETTING_KEYS.llmLastTest) as LlmTestResult | undefined
    return v && typeof v === 'object' && v.text && v.vision ? v : null
  }

  // --- external tools -----------------------------------------------------

  private toolPath(id: ToolId): string | null {
    const v = this.store.get(SETTING_KEYS.toolPath(id))
    return typeof v === 'string' && v !== '' ? v : null
  }

  toolInfo(id: ToolId): ToolInfo {
    const spec = TOOL_SPECS[id]
    const check = this.store.get(SETTING_KEYS.toolCheck(id))
    return {
      id,
      label: spec.label,
      optional: spec.optional,
      usedFor: spec.usedFor,
      manualPath: this.toolPath(id),
      check: isToolCheck(check) ? check : null
    }
  }

  getTools(): ToolInfo[] {
    return TOOL_IDS.map((id) => this.toolInfo(id))
  }

  async detectTools(id?: ToolId, signal?: AbortSignal): Promise<ToolInfo[]> {
    signal?.throwIfAborted()
    const ids = id ? [id] : TOOL_IDS
    const checks = await Promise.all(ids.map(async (toolId) => ({
      toolId,
      check: await detectTool(TOOL_SPECS[toolId], this.toolPath(toolId), this.deps.toolEnv, signal)
    })))
    signal?.throwIfAborted()
    withTransaction(this.deps.db, () => {
      for (const { toolId, check } of checks) this.store.set(SETTING_KEYS.toolCheck(toolId), check)
    })
    return this.getTools()
  }

  async setToolPath(id: ToolId, path: string | null): Promise<ToolInfo> {
    if (path === null) this.store.delete(SETTING_KEYS.toolPath(id))
    else this.store.set(SETTING_KEYS.toolPath(id), path)
    await this.detectTools(id)
    return this.toolInfo(id)
  }

  async chooseToolPath(id: ToolId): Promise<ToolInfo | null> {
    if (!this.deps.chooseFile) throw new Error('File dialog is not available')
    const file = await this.deps.chooseFile(`选择 ${TOOL_SPECS[id].label} 可执行文件`)
    return file === null ? null : this.setToolPath(id, file)
  }

  // --- preferences --------------------------------------------------------

  getTheme(): ThemeName {
    const v = this.store.get(SETTING_KEYS.theme)
    return isThemeName(v) ? v : DEFAULT_THEME
  }

  setTheme(theme: ThemeName): ThemeName {
    this.store.set(SETTING_KEYS.theme, theme)
    return theme
  }

  getPdfEngine(): PdfEngine {
    const v = this.store.get(SETTING_KEYS.pdfEngine)
    return isPdfEngine(v) ? v : DEFAULT_PDF_ENGINE
  }

  setPdfEngine(engine: PdfEngine): PdfEngine {
    this.store.set(SETTING_KEYS.pdfEngine, engine)
    return engine
  }

  async openDataDir(): Promise<void> {
    if (!this.deps.openPath) throw new Error('Opening folders is not available')
    await this.deps.openPath(this.deps.dataDir)
  }
}
