/** Offline smoke test through the real preload and main process. Only the file picker is stubbed. */
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
// Run the reader after Electron exits, using the same persisted sources and a fresh DB connection.
async function checkReader(data) {
  const { runnerImport } = await import('vite')
  const load = async name => (await runnerImport(path.join(root, 'src/main', name + '.ts'))).module
  const { readWordContent } = await load('word/reader/index')
  const { AssetService } = await load('assets/service')
  const { openAppDatabase } = await load('db/index')
  const { db } = openAppDatabase(data)
  try {
    const assets = new AssetService(db, data)
    const sources = db.prepare('SELECT id, name, sha256, equation_count AS count FROM import_sources').all()
    assert.ok(sources.length > 0)
    for (const { id, name, sha256, count } of sources) {
      const dir = path.join(data, 'sources', id)
      const stream = await readWordContent({
        sourcePath: path.join(dir, 'original.doc'),
        cleanedPath: path.join(dir, 'prepared', 'cleaned.docx'),
        async storeImage(image) {
          assert.equal((await assets.importBytes(image.bytes)).id, image.sha256)
        }
      })
      assert.equal(stream.source.sha256, sha256)
      const formulas = stream.paragraphs.flatMap(p => p.items).filter(i => i.type === 'formula')
      assert.equal(formulas.length, count)
      const failures = formulas.filter(f => f.status === 'failed')
      assert.deepEqual(failures.map(f => f.id), count === 961 ? ['f0021', 'f0022'] : [])
      for (const f of failures) assert.ok(f.preview?.part && f.failureReason === 'unsupported-mtef-3')
      const images = Object.values(stream.images)
      assert.equal(images.length, { 715: 34, 1058: 120, 961: 87 }[count])
      const baseline = path.resolve(root, '../../experiments/s0/out', path.parse(name).name, 'content-stream.json')
      const ref = fs.existsSync(baseline) ? JSON.parse(fs.readFileSync(baseline, 'utf8')) : null
      if (ref) assert.equal(ref.source.sha256, sha256)
      for (const image of images) {
        assert.equal(image.origin, 'original-doc', image.id)
        assert.ok(assets.getInfo(image.sha256), image.id)
        if (ref) {
          const original = ref.images[image.id]
          assert.equal(image.sha256, original.sha256, image.id)
          assert.deepEqual(image.originalLocation, { stream: original.original_stream, offset: original.original_offset })
          assert.equal(image.width, original.width)
          assert.equal(image.height, original.height)
          assert.deepEqual(image.crop, original.crop)
          assert.equal(image.placement, original.placement)
        }
      }
      console.log('[word] reader verified', { count, failures: failures.length, originals: images.length, baseline: !!ref })
    }
  } finally {
    db.close()
  }
}

async function smoke() {
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'mathbank-word-'))
  try {
    const result = spawnSync(require('electron'), [__filename], {
      env: { ...process.env, MATHBANK_WORD_SMOKE_TEMP: temp }, stdio: 'inherit', timeout: 620_000
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, 'Electron Word smoke failed')
    await checkReader(path.join(temp, 'bank'))
    console.log('[word] PASS')
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

if (!process.versions.electron) {
  smoke().catch(error => { console.error(error); process.exitCode = 1 })
  return
}
const { app, dialog } = require('electron')
const userData = process.env.MATHBANK_WORD_SMOKE_TEMP
assert.ok(userData)
app.setPath('userData', userData)
const data = path.join(userData, 'bank')
process.env.MATHBANK_DATA_DIR = data
const samples = process.env.MATHBANK_WORD_SAMPLES || path.resolve(root, '../../samples')
const expected = new Map([[7, 715], [8, 1058], [9, 961]])
const files = []
for (const [grade, count] of expected) {
  const source = path.join(samples, grade + '期中药卷--2026年.doc')
  if (grade === 7 || fs.existsSync(source)) files.push({ source, count })
}

// Exercise the same native File bridge the drop zone uses. No renderer-supplied paths.
async function checkNativeFile(contents, file) {
  const dev = contents.debugger
  dev.attach('1.3')
  try {
    await contents.executeJavaScript(`{
      const input = document.createElement('input')
      input.type = 'file'
      input.hidden = true
      input.id = 'word-smoke'
      document.body.append(input)
    }`)
    const { root } = await dev.sendCommand('DOM.getDocument')
    const { nodeId } = await dev.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#word-smoke' })
    await dev.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] })
    const [item] = await contents.executeJavaScript(
      "window.mathBank.dropWordFiles(Array.from(document.querySelector('#word-smoke').files))"
    )
    assert.ok(item.candidate, item.error)
    assert.equal(item.candidate.sha256, hash(file))
    assert.equal(item.candidate.format, 'docx')
    assert.equal(item.candidate.equationCount, files[0].count)
    await contents.executeJavaScript(
      "window.mathBank.invoke('word:discard', " + JSON.stringify(item.candidate.fileId) + ')'
    )
    assert.equal(fs.readdirSync(data).some(n => n.startsWith('.word-')), false)
  } finally {
    dev.detach()
  }
}

const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files.map(f => f.source) })
const timeout = setTimeout(() => { console.error('Word smoke timed out'); app.exit(1) }, 600_000)
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const invoke = (name, ...args) => win.webContents.executeJavaScript(
      'window.mathBank.invoke(...' + JSON.stringify([name, ...args]) + ')'
    )
    try {
      const originals = files.map(f => hash(f.source))
      const results = await invoke('word:choose')
      assert.equal(results.length, files.length)
      for (const [i, result] of results.entries()) {
        assert.ok(result.candidate, result.error)
        const { fileId, name, sha256, equationCount, wmfCleaned, wmfSkipped, pages } = result.candidate
        assert.equal(name, path.basename(files[i].source))
        assert.equal(equationCount, files[i].count)
        assert.equal(sha256, originals[i])
        assert.equal(wmfSkipped, 0)
        assert.ok(pages > 0)
        const published = await invoke('word:confirm', fileId, false)
        assert.equal(published.fileId, fileId)
        const source = path.join(data, 'sources', fileId)
        assert.equal(hash(path.join(source, 'original.doc')), sha256)
        assert.equal(hash(files[i].source), sha256)
        assert.equal(fs.readdirSync(path.join(source, 'prepared', 'pages')).length, pages)
        for (const page of [1, pages]) {
          const bytes = await invoke('word:page', fileId, page)
          assert.equal(Buffer.from(bytes).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
        }
        console.log('[word] verified', { equationCount, wmfCleaned, wmfSkipped, pages })
      }
      await checkNativeFile(win.webContents,
        path.join(data, 'sources', results[0].candidate.fileId, 'prepared', 'cleaned.docx'))
      console.log('[word] Native File DOCX and discard verified.')
      assert.equal((await invoke('questions:list')).items.length, 0)
      assert.equal((await invoke('settings:listLlmCalls')).length, 0)
      console.log('[word] No library questions or cloud calls.')
      clearTimeout(timeout)
      app.quit()
    } catch (error) {
      console.error('[word]', error)
      app.exit(1)
    }
  })
})
require(path.join(root, 'out/main/index.js'))
