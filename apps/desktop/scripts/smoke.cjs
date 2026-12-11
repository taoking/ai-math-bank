/**
 * Smoke test for the built app (not part of `npm run check`; needs a display).
 *
 * Usage: npm run smoke            (builds first)
 *        electron scripts/smoke.cjs
 *
 * Loads the built main process (out/main/index.js) unchanged, opens the
 * settings page (#/settings), waits for it to show the `app:getInfo` result
 * (the "关于" panel), prints it as JSON, checks the task queue IPC
 * (`tasks:list`) and the schema version, saves a screenshot to $SMOKE_OUT_DIR
 * (default: out/smoke/) and quits normally (so the quit path runs too).
 * Exit code 0 = all checks passed; 1 = timeout or error.
 *
 * Runs with its own userData directory, $SMOKE_OUT_DIR/userData, emptied at
 * the start of every run (left in place afterwards for inspection), so it does
 * not touch the dev data (data-dev/) and works while `npm run dev` is open.
 * MATHBANK_DATA_DIR still overrides the data directory if set.
 */
const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')

const root = path.resolve(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const outDir = path.resolve(process.env.SMOKE_OUT_DIR || path.join(root, 'out', 'smoke'))
const TIMEOUT_MS = 20000

// Mirror what `electron .` would do, so name and version match a normal run.
app.setName(pkg.productName || pkg.name)
if (typeof app.setVersion === 'function') app.setVersion(pkg.version)

// Second-instance role: started by the smoke run below with the same userData.
// It must not get the single-instance lock (exit 0); getting it is a failure (exit 2).
const SECOND_INSTANCE_ENV = 'MATHBANK_SMOKE_SECOND_INSTANCE'
const secondUserData = process.env[SECOND_INSTANCE_ENV]
if (secondUserData) {
  app.setPath('userData', secondUserData)
  app.exit(app.requestSingleInstanceLock() ? 2 : 0)
  return
}

// Fresh userData of our own (must be set before the single-instance lock and
// app ready). Not deleted on exit: Chromium still writes to it after 'quit'.
const userData = path.join(outDir, 'userData')
fs.rmSync(userData, { recursive: true, force: true })
fs.mkdirSync(userData, { recursive: true })
app.setPath('userData', userData)

function fail(message) {
  console.error(`[smoke] FAIL: ${message}`)
  app.exit(1)
}

const timer = setTimeout(() => fail(`timed out after ${TIMEOUT_MS} ms`), TIMEOUT_MS)

async function waitUntil(what, predicate, timeoutMs) {
  const end = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** Launch a second instance with the same userData; resolve with its exit code. */
function runSecondInstance() {
  const { spawn } = require('node:child_process')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename], {
      env: { ...process.env, [SECOND_INSTANCE_ENV]: userData },
      stdio: 'inherit'
    })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code))
  })
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.on('console-message', (details) => {
    console.log(`[renderer:${details.level}] ${details.message}`)
  })
  win.webContents.once('did-finish-load', async () => {
    try {
      // The app:getInfo result is shown on the settings page (hash route). Keep
      // re-setting the hash until it sticks: the router may still redirect the
      // empty start route to #/bank after did-finish-load.
      const read = `(() => {
        if (location.hash !== '#/settings') { location.hash = '#/settings'; return null; }
        const dl = document.querySelector('[data-testid="app-info"]');
        if (!dl) return null;
        const pick = (f) => dl.querySelector('[data-field="' + f + '"]')?.textContent ?? null;
        return { version: pick('version'), platform: pick('platform'), dataDir: pick('dataDir'),
                 bridge: typeof window.mathBank, nodeRequire: typeof window.require };
      })()`
      let info = null
      while (!info) {
        info = await win.webContents.executeJavaScript(read)
        if (!info) await new Promise((r) => setTimeout(r, 100))
      }
      const image = await win.webContents.capturePage()
      const shot = path.join(outDir, 'app-info.png')
      fs.writeFileSync(shot, image.toPNG())
      console.log(`[smoke] app:getInfo rendered: ${JSON.stringify(info)}`)
      console.log(`[smoke] screenshot: ${shot}`)

      // Task queue IPC answers and the tasks migration ran in Electron's SQLite.
      const ipc = await win.webContents.executeJavaScript(`Promise.all([
        window.mathBank.invoke('tasks:list'),
        window.mathBank.invoke('db:status')
      ]).then(([tasks, status]) => ({ tasks: Array.isArray(tasks) ? tasks.length : String(tasks),
                                       schemaVersion: status.schemaVersion }))`)
      console.log(`[smoke] tasks:list / db:status: ${JSON.stringify(ipc)}`)
      if (ipc.tasks !== 0) throw new Error(`tasks:list returned ${ipc.tasks} on a fresh database`)
      if (!(ipc.schemaVersion >= 2)) throw new Error(`schema version ${ipc.schemaVersion} < 2`)

      // A second launch exits at once and brings the existing window back.
      win.minimize()
      await waitUntil('window minimized', () => win.isMinimized(), 5000)
      const code = await runSecondInstance()
      if (code !== 0) throw new Error(`second instance exited with ${code} (expected 0)`)
      await waitUntil('window restored by second-instance', () => !win.isMinimized(), 5000)
      console.log('[smoke] second instance exited; existing window restored')

      // Quit normally: will-quit stops the task queue and closes the database.
      clearTimeout(timer)
      setTimeout(() => fail('app did not quit within 10 s'), 10000).unref()
      app.quit()
    } catch (err) {
      fail(String(err))
    }
  })
})

app.on('quit', (_event, exitCode) => {
  if (exitCode === 0) console.log('[smoke] quit cleanly')
})

// The app is single-instance per userData; with a fresh userData the lock is
// always free, but if it were not, the main process would just exit 0, which
// must not count as a pass.
if (!app.requestSingleInstanceLock()) {
  fail('could not get the single-instance lock')
} else {
  require(path.join(root, 'out', 'main', 'index.js'))
}
