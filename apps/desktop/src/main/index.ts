import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron'
import { ASSET_SCHEME, createAssetProtocolHandler } from './assets/protocol'
import { AssetService } from './assets/service'
import { resolveDataDir } from './dataDir'
import { describeStartupError, openAppDatabase, type Database } from './db'
import { createHandlers } from './handlers'
import { registerIpcHandlers } from './ipc/register'
import { createSenderGuard } from './ipc/sender'
import { createTaskQueue, type TaskQueue } from './tasks'
import { createNavigationGuard } from './window/navigation'
import { nextQuitState, type QuitState } from './window/quit'

const RENDERER_INDEX = path.join(__dirname, '../renderer/index.html')
const DEV_URL = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined

// Keep this scheme non-standard so Chromium preserves the case of the asset ID.
// corsEnabled lets the file:// renderer load anonymous images into a cropping canvas.
protocol.registerSchemesAsPrivileged([
  { scheme: ASSET_SCHEME, privileges: { secure: true, corsEnabled: true } }
])

const navigationGuard = createNavigationGuard({
  openExternal: (url) => void shell.openExternal(url)
})

// Applies to every WebContents the app ever creates.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event) => navigationGuard.onWillNavigate(event))
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler((details) => navigationGuard.windowOpenHandler(details))
})

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'MathBank',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())
  win.on('close', () => { quitState = nextQuitState(quitState, 'close') })
  win.once('closed', () => {
    if (quitState === 'closing') {
      // Let Electron remove the window and finish any quit already in progress.
      setImmediate(() => {
        if (quitState === 'closing') app.quit()
      })
    }
  })

  if (DEV_URL) {
    void win.loadURL(DEV_URL)
  } else {
    void win.loadFile(RENDERER_INDEX)
  }
  return win
}

let db: Database | undefined
let tasks: TaskQueue | undefined
let quitState: QuitState = 'idle'

/** Bring the existing window to the front (another launch was attempted). */
function focusMainWindow(): void {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function startApp(): void {
  const dataDir = resolveDataDir({ userDataPath: app.getPath('userData'), isPackaged: app.isPackaged })
  try {
    db = openAppDatabase(dataDir).db
  } catch (err) {
    console.error('[db] startup failed:', err)
    dialog.showErrorBox('MathBank 无法打开题库', describeStartupError(err, dataDir))
    app.exit(1)
    return
  }
  tasks = createTaskQueue({ db, dataDir })
  const assets = new AssetService(db, dataDir)
  protocol.handle(ASSET_SCHEME, createAssetProtocolHandler(
    dataDir, (id) => assets.getInfo(id), DEV_URL ? new URL(DEV_URL).origin : undefined
  ))
  const handlers = createHandlers({
    appVersion: app.getVersion(),
    platform: process.platform,
    dataDir,
    db,
    tasks
  })
  app.once('will-quit', () => { void handlers['word:cancelPreflight'].handle() })
  registerIpcHandlers(ipcMain, handlers, {
    isTrustedSender: createSenderGuard({ devUrl: DEV_URL, indexHtmlPath: RENDERER_INDEX })
  })
  // Marks tasks left running by the previous run as interrupted, then executes queued ones.
  tasks.start()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
}

// One instance per userData: the main process owns the only database connection
// (task queue, backups and sources/ writes rely on that). `exit`, not `quit`, so
// a second instance never reaches startApp and never opens the database.
if (!app.requestSingleInstanceLock()) {
  console.error('[main] another MathBank instance is already running; exiting')
  app.exit(0)
} else {
  app.on('second-instance', focusMainWindow)
  void app.whenReady().then(startApp)
}

app.on('before-quit', () => { quitState = nextQuitState(quitState, 'before-quit') })

// Stop the task queue first (running tasks -> interrupted), then close the
// database; closing checkpoints the WAL back into bank.sqlite.
app.on('will-quit', () => {
  quitState = nextQuitState(quitState, 'will-quit')
  tasks?.stop()
  if (db?.isOpen) db.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
