import path from 'node:path'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { resolveDataDir } from './dataDir'
import { createHandlers } from './handlers'
import { registerIpcHandlers } from './ipc/register'
import { createSenderGuard } from './ipc/sender'
import { createNavigationGuard } from './window/navigation'

const RENDERER_INDEX = path.join(__dirname, '../renderer/index.html')
const DEV_URL = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined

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

  if (DEV_URL) {
    void win.loadURL(DEV_URL)
  } else {
    void win.loadFile(RENDERER_INDEX)
  }
  return win
}

void app.whenReady().then(() => {
  const handlers = createHandlers({
    appVersion: app.getVersion(),
    platform: process.platform,
    dataDir: resolveDataDir({ userDataPath: app.getPath('userData'), isPackaged: app.isPackaged })
  })
  registerIpcHandlers(ipcMain, handlers, {
    isTrustedSender: createSenderGuard({ devUrl: DEV_URL, indexHtmlPath: RENDERER_INDEX })
  })
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
