/**
 * Smoke test for the built app (not part of `npm run check`; needs a display).
 *
 * Usage: npm run smoke            (builds first)
 *        electron scripts/smoke.cjs
 *
 * Loads the built main process (out/main/index.js) unchanged, opens the
 * settings page (#/settings), waits for it to show the `app:getInfo` result
 * (the "关于" panel), prints it as JSON, saves a
 * screenshot to $SMOKE_OUT_DIR (default: out/smoke/) and exits.
 * Exit code 0 = page rendered app info; 1 = timeout or error.
 */
const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')

const root = path.resolve(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const outDir = path.resolve(process.env.SMOKE_OUT_DIR || path.join(root, 'out', 'smoke'))
const TIMEOUT_MS = 20000

// Mirror what `electron .` would do, so version and userData match a normal run.
app.setName(pkg.productName || pkg.name)
if (typeof app.setVersion === 'function') app.setVersion(pkg.version)

function fail(message) {
  console.error(`[smoke] FAIL: ${message}`)
  app.exit(1)
}

const timer = setTimeout(() => fail(`timed out after ${TIMEOUT_MS} ms`), TIMEOUT_MS)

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
      fs.mkdirSync(outDir, { recursive: true })
      const image = await win.webContents.capturePage()
      const shot = path.join(outDir, 'app-info.png')
      fs.writeFileSync(shot, image.toPNG())
      console.log(`[smoke] app:getInfo rendered: ${JSON.stringify(info)}`)
      console.log(`[smoke] screenshot: ${shot}`)
      clearTimeout(timer)
      app.exit(0)
    } catch (err) {
      fail(String(err))
    }
  })
})

// The app is single-instance (per userData). If `npm run dev` or the app is
// running, the main process would just exit 0, which must not count as a pass.
if (!app.requestSingleInstanceLock()) {
  fail('another MathBank instance is running (close npm run dev / the app first)')
} else {
  require(path.join(root, 'out', 'main', 'index.js'))
}
