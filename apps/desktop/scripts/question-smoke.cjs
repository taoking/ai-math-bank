/**
 * Run two real Electron processes against the same temporary question bank.
 * Only the OS file chooser is stubbed; the file, renderer and asset IPC are real.
 */
/* global window, document, MouseEvent */
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const outDir = path.resolve(process.env.SMOKE_OUT_DIR || path.join(root, 'out', 'smoke'))
const phase = process.env.MATHBANK_QUESTION_SMOKE_PHASE

if (!phase) {
  const electron = require('electron')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mathbank-question-'))
  try {
    for (const step of ['write', 'verify']) {
      const result = spawnSync(electron, [__filename], {
        env: { ...process.env, MATHBANK_QUESTION_SMOKE_PHASE: step, MATHBANK_QUESTION_SMOKE_TEMP: temp,
          MATHBANK_DATA_DIR: path.join(temp, 'data') },
        stdio: 'inherit',
        timeout: 65000
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0, `Electron ${step} process exited with ${result.status ?? result.signal}`)
    }
    console.log(`[question] PASS; screenshots in ${outDir}`)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
  return
}

const { app, dialog } = require('electron')
const temp = process.env.MATHBANK_QUESTION_SMOKE_TEMP
const checkpoint = path.join(temp, 'question.json')
const figure = path.join(temp, 'triangle.png')
const userData = path.join(temp, 'profile')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
app.setPath('userData', userData)
app.setName('MathBank')
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [figure] })

function fail(error) {
  console.error('[question] FAIL', error)
  app.exit(1)
}
const deadline = setTimeout(() => fail(`${phase} timed out`), 55000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function installPageHelpers() {
  const find = (selector) => {
    const element = document.querySelector(selector)
    if (!element) throw new Error(`Missing ${selector}`)
    return element
  }
  window.__q = {
    click(text, scope = 'body') {
      const controls = [...find(scope).querySelectorAll('button, a')]
      const control = controls.find((item) => !item.disabled && [item.textContent.replace(/\s+/g, ' ').trim(), item.getAttribute('aria-label'), item.getAttribute('title')]
        .some((label) => label?.startsWith(text)))
      if (!control) throw new Error(`Cannot click "${text}" in ${scope}`)
      control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      control.click()
    },
    set(selector, value) {
      const input = find(selector)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
      input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    },
    caret(selector) {
      const target = find(selector)
      find('.qed-doc').focus()
      const range = document.createRange()
      range.selectNodeContents(target)
      range.collapse(false)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    },
    type(selector, text) {
      this.caret(selector)
      if (!document.execCommand('insertText', false, text)) throw new Error(`Typing into ${selector} failed`)
    },
    imageReady(selector) {
      const image = document.querySelector(selector)
      return !!image?.complete && image.naturalWidth > 0
    },
    currentId() {
      return Number(window.location.hash.split('/')[2])
    }
  }
  return true
}

function nodesOfType(node, type) {
  return [...(node.type === type ? [node] : []), ...(node.content ?? []).flatMap((child) => nodesOfType(child, type))]
}

app.on('browser-window-created', (_event, win) => {
  const errors = []
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message)
  })
  win.webContents.once('did-finish-load', async () => {
    const js = (source) => win.webContents.executeJavaScript(source)
    const wait = async (description, source) => {
      const until = Date.now() + 8000
      do {
        const result = await js(source)
        if (result) return result
        await sleep(60)
      } while (Date.now() < until)
      throw new Error(`Timed out waiting for ${description}`)
    }
    const invoke = (channel, ...args) => js(`window.mathBank.invoke(${[channel, ...args].map((value) => JSON.stringify(value)).join(', ')})`)
    const click = (text, scope) => js(`__q.click(${JSON.stringify(text)}, ${JSON.stringify(scope)})`)
    const type = (selector, value) => js(`__q.type(${JSON.stringify(selector)}, ${JSON.stringify(value)})`)
    const screenshot = async (name) => {
      await js('document.fonts.ready.then(() => true)')
      const image = await win.webContents.capturePage()
      const scaled = image.resize({ width: 1440 })
      for (const quality of [90, 80, 70, 60]) {
        const jpg = scaled.toJPEG(quality)
        if (jpg.length >= 300000) continue
        fs.writeFileSync(path.join(outDir, `${name}.jpg`), jpg)
        return
      }
      throw new Error(`Screenshot ${name} exceeds 300 KB`)
    }
    const addFormula = async (button, latex) => {
      await click(button, '.qed-toolbar')
      await wait('formula editor', '!!document.querySelector(".fx-pop")')
      await click('LaTeX 源码', '.fx-pop')
      await js(`__q.set('.fx-src', ${JSON.stringify(latex)})`)
      await click('确定', '.fx-pop')
      await wait('formula inserted', '!document.querySelector(".fx-pop")')
    }
    const openNew = async () => {
      await click('新建题目', '.question-actions')
      await wait('editor route', '!!document.querySelector(".qed-doc")')
      return js('__q.currentId()')
    }

    try {
      win.setContentSize(1440, 900)
      await js(`(${installPageHelpers.toString()})()`)
      await wait('bank route', '!!document.querySelector("[data-page=bank] .question-actions")')

      if (phase === 'write') {
        await wait('empty bank', '!!document.querySelector(".empty-title")')
        const id = await openNew()
        const created = await invoke('questions:get', id)
        assert.equal(created.type, 'solve')
        assert.equal(created.reviewStatus, 'accepted')
        assert.deepEqual(created.stem.doc.content, [{ type: 'paragraph' }])

        const first = '.qed-doc > p:first-child'
        await type(first, '如图，在三角形 ABC 中，已知 ')
        await addFormula('插入行内公式', 'BC=8\\text{ cm}')
        await type(first, '，高为 5 cm，面积为 ')
        await click('填空横线', '.qed-toolbar')
        await type(first, ' cm²。')
        await addFormula('插入独立公式', 'S_{\\triangle ABC}=\\frac{1}{2}\\,BC\\cdot AD')

        const png = await js(`(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 230; canvas.height = 125;
          const g = canvas.getContext('2d');
          g.fillStyle = 'white'; g.fillRect(0, 0, 230, 125);
          g.strokeStyle = 'black'; g.fillStyle = 'black'; g.lineWidth = 1.4;
          g.beginPath(); g.moveTo(42, 95); g.lineTo(103, 25); g.lineTo(189, 95); g.closePath(); g.stroke();
          g.setLineDash([4, 3]); g.beginPath(); g.moveTo(103, 25); g.lineTo(103, 95); g.stroke();
          g.setLineDash([]); g.strokeRect(103, 87, 8, 8);
          g.font = '15px serif'; g.fillText('A', 99, 22); g.fillText('B', 29, 110);
          g.fillText('C', 190, 110); g.fillText('D', 99, 111);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
          return Array.from(new Uint8Array(await blob.arrayBuffer()));
        })()`)
        fs.writeFileSync(figure, Buffer.from(png))
        await js(`__q.caret(${JSON.stringify(first)})`)
        await click('图片', '.qed-toolbar')
        await click('插入图片', '.qed-menu')
        await wait('imported image', `__q.imageReady('.qed-doc .ed-img img')`)
        const originalUrl = await js(`document.querySelector('.ed-img img').getAttribute('src')`)
        const originalId = originalUrl.replace('mathbank-asset://', '')
        await js(`(() => {
          const image = document.querySelector('.ed-img');
          const rect = image.getBoundingClientRect();
          const options = { bubbles: true, clientX: rect.left + 20, clientY: rect.top + 20 };
          image.dispatchEvent(new MouseEvent('mousedown', options));
          image.dispatchEvent(new MouseEvent('mouseup', options));
        })()`)
        await wait('crop action', `[...document.querySelectorAll('.qed-ctxbar button')].some((button) => button.textContent.includes('裁剪'))`)
        await click('裁剪', '.qed-ctxbar')
        await wait('crop dialog', `__q.imageReady('.modal img')`)
        await click('应用裁剪', '.modal')
        await wait('cropped image', `!document.querySelector('.modal') && document.querySelector('.ed-img img')?.getAttribute('src') !== ${JSON.stringify(originalUrl)}`)
        const croppedUrl = await js(`document.querySelector('.ed-img img').getAttribute('src')`)
        const cropped = await invoke('assets:getInfo', croppedUrl.replace('mathbank-asset://', ''))
        assert.equal(cropped.derivedFrom, originalId)
        assert.ok(cropped.width < 230 && cropped.height < 125)
        console.log('[question] imported PNG and cropped through mathbank-asset protocol')

        await js(`__q.caret(${JSON.stringify(first)})`)
        await click('表格', '.qed-toolbar')
        const cells = ['底边（cm）', '高（cm）', '面积（cm²）', '8', '5', '待求']
        for (const [i, value] of cells.entries()) {
          await type(`.qed-doc tr:nth-child(${Math.floor(i / 3) + 1}) td:nth-child(${i % 3 + 1}) p`, value)
        }
        await js(`__q.caret(${JSON.stringify(first)})`)
        await click('A.选项组', '.qed-toolbar')
        for (const [i, option] of ['13', '20', '26', '40'].entries()) {
          await type(`.qed-doc .q-opt:nth-child(${i + 1}) p`, option)
        }
        await click('添加小问', '.qed-toolbar')
        await type('.qed-doc .q-sub:nth-child(1) p', '写出三角形 ABC 面积的计算过程。')
        await click('添加小问', '.qed-toolbar')
        await type('.qed-doc .q-sub:nth-child(2) p', '若底边不变、高扩大为原来的 2 倍，面积变为多少？')

        await js(`(() => {
          const panel = document.querySelector('.question-properties');
          const labels = [...panel.querySelectorAll('.question-grades label')];
          for (const grade of ['七上', '八上']) labels.find((label) => label.textContent.trim() === grade).click();
          __q.set('.question-properties select:nth-of-type(1)', 'fill');
          __q.set('.question-properties label:nth-child(2) select', '3');
          __q.set('.question-properties input[type=number]', '6.5');
          __q.set('.question-properties input[maxlength="500"]', '七年级 · 几何专题练习');
          __q.set('.question-properties textarea', '板书时标出垂足 D，再比较同底三角形的面积。');
        })()`)
        for (const tag of ['三角形', '面积']) {
          await js(`__q.set('input[aria-label="添加标签"]', ${JSON.stringify(tag)})`)
          await click('添加', '.question-tag-input')
        }
        // Leave immediately to exercise the route blocker, then inspect the saved record.
        await click('← 返回详情', '.question-actions')
        await wait('saved detail', `!!document.querySelector('[data-page=question-detail]')`)
        const firstSave = await invoke('questions:get', id)
        assert.deepEqual(
          [firstSave.grades, firstSave.type, firstSave.difficulty, firstSave.tags, firstSave.defaultScore, firstSave.sourceLabel, firstSave.note],
          [['g7a', 'g8a'], 'fill', 3, ['三角形', '面积'], 6.5, '七年级 · 几何专题练习', '板书时标出垂足 D，再比较同底三角形的面积。']
        )
        for (const nodeType of ['mathInline', 'mathBlock', 'image', 'table', 'choices', 'blank']) {
          assert.equal(nodesOfType(firstSave.stem.doc, nodeType).length, 1, nodeType)
        }
        assert.equal(nodesOfType(firstSave.stem.doc, 'subQuestion').length, 2)
        assert.equal((await invoke('questions:listVersions', id)).length, 1)
        assert.deepEqual(nodesOfType(firstSave.stem.doc, 'image')[0].attrs.assetId, cropped.id)
        console.log('[question] saved all requested content and properties; one initial version')

        // Use a separate question to assert a native quit flush without changing the checkpoint.
        await click('← 返回题库', '.question-actions')
        await wait('bank route', '!!document.querySelector("[data-page=bank] .question-actions")')
        const closeId = await openNew()
        // This clipboard shape represents Finder supplying Files plus filename text.
        await js(`(() => {
          __q.caret(${JSON.stringify(first)});
          const transfer = new DataTransfer();
          transfer.setData('text/plain', 'triangle.png');
          transfer.items.add(new File([new Uint8Array(${JSON.stringify(png)})], 'triangle.png', { type: 'image/png' }));
          document.querySelector('.qed-doc').dispatchEvent(new ClipboardEvent('paste', {
            clipboardData: transfer, bubbles: true, cancelable: true
          }));
        })()`)
        await wait('pasted image file', `document.querySelectorAll('.ed-img img').length === 1`)
        assert.equal(errors.length, 0, errors.join(' | '))
        // Chromium honors beforeunload cancellation after trusted user input.
        await wait('window shown', 'document.visibilityState === "visible"')
        win.focus()
        const point = await js(`(() => {
          const { left, top, width, height } = document.querySelector('.question-actions').getBoundingClientRect();
          return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) };
        })()`)
        win.webContents.sendInputEvent({ ...point, type: 'mouseDown', button: 'left', clickCount: 1 })
        win.webContents.sendInputEvent({ ...point, type: 'mouseUp', button: 'left', clickCount: 1 })
        await wait('user activation', 'navigator.userActivation.hasBeenActive')

        await js(`__q.set('.question-properties input[type=number]', '4.25')`)
        app.quit()
        await wait('quit blocked by invalid score', `document.querySelector('dialog[open]')?.textContent.includes('放弃改动并关闭')`)
        await click('返回修改', 'dialog[open]')
        assert.equal(await js(`document.querySelector('.question-properties input[type=number]').value`), '4.25')
        assert.equal((await invoke('questions:get', closeId)).defaultScore, null)
        await js(`__q.set('.question-properties input[type=number]', '')`)
        await js(`__q.set('.question-properties textarea', '退出时立即保存')`)
        assert.notEqual((await invoke('questions:get', closeId)).note, '退出时立即保存')
        let quitBlocked = false
        win.webContents.once('will-prevent-unload', () => { quitBlocked = true })
        app.once('will-quit', () => {
          fs.writeFileSync(checkpoint, JSON.stringify({ firstSave, closeId, quitBlocked }))
        })
        app.quit()
      } else {
        assert.ok(fs.existsSync(checkpoint), 'quit with pending edits must reach will-quit')
        const { firstSave, closeId, quitBlocked } = JSON.parse(fs.readFileSync(checkpoint, 'utf8'))
        assert.equal(quitBlocked, true, 'initial app.quit() must be blocked while the save runs')
        const { id } = firstSave
        assert.deepEqual(await invoke('questions:get', id), firstSave)
        const closed = await invoke('questions:get', closeId)
        assert.equal(closed.note, '退出时立即保存')
        assert.equal(nodesOfType(closed.stem.doc, 'image').length, 1)
        console.log('[question] restart matches questions:get exactly, including the quit-time save')

        await wait('bank cards', `!!document.querySelector('a[href="#/questions/${id}"]')`)
        await js(`document.querySelector('.question-card-stem[href="#/questions/${id}"]').click()`)
        await wait('detail after restart', `__q.imageReady('.question-sheet img') && document.querySelectorAll('.question-sheet .q-sub').length === 2`)
        assert.equal(await js(`document.querySelector('.question-properties').textContent.includes(${JSON.stringify(firstSave.note)})`), true)
        assert.equal(await js(`document.querySelectorAll('.question-sheet .katex').length`), 2)
        await click('编辑', '.question-actions')
        await wait('editor after restart', `__q.imageReady('.qed-doc .ed-img img') && document.querySelectorAll('.qed-doc .q-sub').length === 2`)
        const readEditor = await js(`(() => {
          const editor = document.querySelector('.qed-doc');
          const panel = document.querySelector('.question-properties');
          return {
            counts: ['.katex', '.ed-img', 'table', '.q-choices', '.blank', '.q-sub'].map((selector) => editor.querySelectorAll(selector).length),
            grades: [...panel.querySelectorAll('.question-grades input:checked')].map((input) => input.parentElement.textContent.trim()),
            fields: [...panel.querySelectorAll('select, input[type=number], input[maxlength="500"], textarea')].map((input) => input.value),
            tags: [...panel.querySelectorAll('.question-chips button')].map((button) => button.getAttribute('aria-label').slice(5))
          };
        })()`)
        assert.deepEqual(readEditor, {
          counts: [2, 1, 1, 1, 1, 2], grades: ['七上', '八上'], tags: firstSave.tags,
          fields: ['fill', '3', '6.5', firstSave.sourceLabel, firstSave.note]
        })
        await screenshot('question-edit-light')
        await click('深色', '.theme-switch')
        await wait('dark theme', 'document.documentElement.dataset.theme === "dark"')
        await screenshot('question-edit-dark')
        await click('浅色', '.theme-switch')
        await wait('light theme', 'document.documentElement.dataset.theme === "light"')
        assert.deepEqual(await invoke('questions:get', id), firstSave)

        await type('.qed-doc .q-sub:nth-child(2) p', ' 请写出理由。')
        await click('← 返回详情', '.question-actions')
        await wait('history from the new session', `document.querySelectorAll('.question-history li').length === 2`)
        const edited = await invoke('questions:get', id)
        assert.equal(edited.revision, firstSave.revision + 1)
        assert.match(JSON.stringify(edited.stem), /请写出理由/)
        const [latest] = await invoke('questions:listVersions', id)
        assert.deepEqual((await invoke('questions:getVersion', id, latest.id)).snapshot, firstSave)
        await click('查看', '.question-history')
        await wait('historical snapshot', `__q.imageReady('.question-version-preview img')`)
        assert.equal(await js(`document.querySelector('.question-version-preview .q-view').textContent.includes('请写出理由')`), false)
        await click('关闭', 'dialog[open]')
        await click('恢复', '.question-history')
        await click('确认恢复', 'dialog[open]')
        await wait('restored detail', `document.querySelectorAll('.question-history li').length === 3 && __q.imageReady('.question-sheet img')`)
        const restored = await invoke('questions:get', id)
        assert.deepEqual(restored, { ...firstSave, revision: edited.revision + 1, updatedAt: restored.updatedAt })
        await screenshot('question-detail-light')
        console.log('[question] detail/editor render persisted values; preview and restore match the old snapshot')

        await click('← 返回题库', '.question-actions')
        await wait('bank cards after restore', `!!document.querySelector('a[href="#/questions/${closeId}"]')`)
        await js(`document.querySelector('a[href="#/questions/${closeId}"]').closest('li').querySelector('.btn-danger-text').click()`)
        await click('删除题目', 'dialog[open]')
        await wait('soft-deleted card removed', `!document.querySelector('a[href="#/questions/${closeId}"]')`)
        assert.equal(await invoke('questions:get', closeId), null)
        assert.equal(errors.length, 0, errors.join(' | '))
        app.quit()
      }
    } catch (error) {
      fail(error)
    }
  })
})

app.on('will-quit', () => clearTimeout(deadline))
require(path.join(root, 'out', 'main', 'index.js'))
