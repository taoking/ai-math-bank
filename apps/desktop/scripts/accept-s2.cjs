/**
 * T020 S2 acceptance: supplementary end-to-end regression on top of smoke:question.
 * Runs several real Electron processes against one temporary question bank
 * (MATHBANK_DATA_DIR) and records one result per acceptance criterion.
 * Only the OS file chooser is stubbed; IPC, asset files, the native clipboard
 * (macOS, set via osascript) and the quit path are real.
 *
 * Phases (each one is a fresh process = an app restart):
 *   create   T020-1 build 3 questions, T020-4 asset dedupe and crop
 *   restart1 T020-1 verify, T020-2 three edit sessions + restore, T020-3 delete
 *   restart2 T020-2/3 verify, T020-5 clipboard paste, T020-6 quit with pending edits
 *   restart3 T020-6 verify the quit-time save
 */
/* global window, document, MouseEvent */
const assert = require('node:assert/strict')
const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const outDir = path.resolve(process.env.ACCEPT_OUT_DIR || path.join(root, 'out', 'accept-s2'))
const phase = process.env.MATHBANK_ACCEPT_PHASE
const PHASES = ['create', 'restart1', 'restart2', 'restart3']

function leftoverProcesses(marker) {
  try {
    return execFileSync('pgrep', ['-f', marker]).toString().trim().split('\n').filter(Boolean)
  } catch {
    return [] // pgrep exits 1 when nothing matches
  }
}

if (!phase) {
  const electron = require('electron')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mathbank-accept-'))
  const resultsFile = path.join(temp, 'results.jsonl')
  const record = (name, ok, detail = '') => fs.appendFileSync(resultsFile, JSON.stringify({ phase: 'runner', name, ok, detail }) + '\n')
  fs.mkdirSync(outDir, { recursive: true })
  try {
    for (const step of PHASES) {
      const started = Date.now()
      const result = spawnSync(electron, [__filename], {
        env: { ...process.env, MATHBANK_ACCEPT_PHASE: step, MATHBANK_ACCEPT_TEMP: temp, MATHBANK_DATA_DIR: path.join(temp, 'data') },
        stdio: 'inherit',
        timeout: 170000
      })
      const seconds = ((Date.now() - started) / 1000).toFixed(1)
      const status = result.error ? String(result.error) : result.status ?? result.signal
      console.log(`[accept] phase ${step} exited with ${status} after ${seconds}s`)
      if (step === 'restart2') record('T020-6a ⌘Q 有未保存改动时进程退出（退出码 0）', result.status === 0, `exit ${status}`)
      else record(`进程 ${step} 正常退出`, result.status === 0, `exit ${status}`)
      // Give Chromium helpers a moment, then make sure nothing of this run survives.
      spawnSync('sleep', ['1'])
      const left = leftoverProcesses(temp)
      record(`进程 ${step} 退出后无残留 Electron 进程`, left.length === 0, left.join(','))
    }
  } finally {
    try { execFileSync('osascript', ['-e', 'set the clipboard to ""']) } catch { /* not macOS */ }
    const results = fs.existsSync(resultsFile)
      ? fs.readFileSync(resultsFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      : []
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
    const failed = results.filter((item) => !item.ok)
    for (const item of failed) console.log(`[accept] FAIL ${item.name}: ${item.detail}`)
    console.log(`[accept] ${results.length - failed.length} passed, ${failed.length} failed; results in ${path.join(outDir, 'results.json')}`)
    fs.rmSync(temp, { recursive: true, force: true })
    process.exitCode = failed.length || results.length === 0 ? 1 : 0
  }
  return
}

const { app, dialog, nativeImage, Menu } = require('electron')
const temp = process.env.MATHBANK_ACCEPT_TEMP
const dataDir = process.env.MATHBANK_DATA_DIR
const stateFile = path.join(temp, 'state.json')
const resultsFile = path.join(temp, 'results.jsonl')
const userData = path.join(temp, 'profile')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(outDir, { recursive: true })
app.setPath('userData', userData)
app.setName('MathBank')

let nextFigure = null
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [nextFigure] })

const readState = () => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {})
const writeState = (changes) => fs.writeFileSync(stateFile, JSON.stringify({ ...readState(), ...changes }))
const record = (name, ok, detail = '') => {
  fs.appendFileSync(resultsFile, JSON.stringify({ phase, name, ok, detail }) + '\n')
  console.log(`[accept] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
/** Soft check: record the outcome and keep going so one failure does not hide the rest. */
async function check(name, fn) {
  try {
    const detail = await fn()
    record(name, true, typeof detail === 'string' ? detail : '')
    return true
  } catch (error) {
    record(name, false, String(error?.message ?? error).split('\n').slice(0, 6).join(' '))
    return false
  }
}

function abort(error) {
  record(`${phase} 阶段未完成`, false, String(error?.stack ?? error).split('\n').slice(0, 4).join(' '))
  app.exit(1)
}
const deadline = setTimeout(() => abort(`${phase} timed out`), 150000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A distinct PNG per seed (stripes + frame) written with Electron's encoder. */
function writePng(file, width, height, seed) {
  const bitmap = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2
      const stripe = Math.floor((x + y * seed) / (6 + seed)) % 2 === 0
      bitmap[i] = edge ? 0 : stripe ? 40 * seed % 256 : 255 // B
      bitmap[i + 1] = edge ? 0 : stripe ? 90 : 255 // G
      bitmap[i + 2] = edge ? 0 : stripe ? 200 - 30 * seed : 255 // R
      bitmap[i + 3] = 255
    }
  }
  const bytes = nativeImage.createFromBitmap(bitmap, { width, height }).toPNG()
  fs.writeFileSync(file, bytes)
  return createHash('sha256').update(bytes).digest('hex')
}

function assetFiles() {
  const dir = path.join(dataDir, 'assets')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { recursive: true })
    .filter((name) => fs.statSync(path.join(dir, name)).isFile())
    .map((name) => path.basename(name))
    .sort()
}

function osascript(...args) {
  execFileSync('osascript', args)
}

function nodesOfType(node, type) {
  return [...(node.type === type ? [node] : []), ...(node.content ?? []).flatMap((child) => nodesOfType(child, type))]
}
const textOf = (node) => node.type === 'text' ? node.text : (node.content ?? []).map(textOf).join('')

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
    grades(labels) {
      for (const label of [...document.querySelectorAll('.question-properties .question-grades label')]) {
        const input = label.querySelector('input')
        if (input.checked !== labels.includes(label.textContent.trim())) input.click()
      }
    },
    imagesReady(scope) {
      const images = [...document.querySelectorAll(`${scope} img`)]
      return images.length > 0 && images.every((image) => image.complete && image.naturalWidth > 0)
    },
    currentId() {
      return Number(window.location.hash.split('/')[2])
    }
  }
  return true
}

app.on('browser-window-created', (_event, win) => {
  const errors = []
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message)
  })
  win.webContents.once('did-finish-load', async () => {
    const js = (source) => win.webContents.executeJavaScript(source)
    const wait = async (description, source, ms = 8000) => {
      const until = Date.now() + ms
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
    const caret = (selector) => js(`__q.caret(${JSON.stringify(selector)})`)
    const screenshot = async (name) => {
      await js('document.fonts.ready.then(() => true)')
      const image = await win.webContents.capturePage()
      const scaled = image.resize({ width: 1280 })
      for (const quality of [85, 75, 65, 55]) {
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
    const insertImage = async (file, scope) => {
      const before = await js(`document.querySelectorAll('.qed-doc .ed-img').length`)
      nextFigure = file
      await click('图片', '.qed-toolbar')
      await click('插入图片', '.qed-menu')
      await wait('imported image', `document.querySelectorAll('.qed-doc .ed-img').length === ${before + 1} && __q.imagesReady(${JSON.stringify(scope)})`)
    }
    const openNew = async () => {
      await click('新建题目', '.question-actions')
      await wait('editor route', '!!document.querySelector(".qed-doc")')
      return js('__q.currentId()')
    }
    const setProperties = async ({ grades, type: questionType, difficulty, tags, score, source, note }) => {
      await js(`__q.grades(${JSON.stringify(grades)})`)
      await js(`__q.set('.question-properties .flow-grid label:nth-child(1) select', ${JSON.stringify(questionType)})`)
      await js(`__q.set('.question-properties .flow-grid label:nth-child(2) select', ${JSON.stringify(String(difficulty))})`)
      await js(`__q.set('.question-properties input[type=number]', ${JSON.stringify(String(score))})`)
      await js(`__q.set('.question-properties input[maxlength="500"]', ${JSON.stringify(source)})`)
      await js(`__q.set('.question-properties textarea', ${JSON.stringify(note)})`)
      for (const tag of tags) {
        await js(`__q.set('input[aria-label="添加标签"]', ${JSON.stringify(tag)})`)
        await click('添加', '.question-tag-input')
      }
    }
    const backToDetail = async () => {
      await click('← 返回详情', '.question-actions')
      await wait('saved detail', `!!document.querySelector('[data-page=question-detail]')`)
    }
    const toBank = async () => {
      await js(`window.location.hash = '#/bank'`)
      await wait('bank route', '!!document.querySelector("[data-page=bank] .question-actions")')
      await wait('bank loaded', '!document.querySelector("[data-page=bank] [role=status]")')
    }
    const openEdit = async (id) => {
      await js(`window.location.hash = '#/questions/${id}/edit'`)
      await wait('editor route', `!!document.querySelector('.qed-doc') && !!document.querySelector('.question-properties select')`)
    }
    const openDetail = async (id) => {
      await js(`window.location.hash = '#/questions/${id}'`)
      await wait('detail route', `!!document.querySelector('[data-page=question-detail] .question-sheet')`)
    }
    const bankOrder = () => js(`[...document.querySelectorAll('.question-card .question-card-stem')].map((a) => Number(a.getAttribute('href').split('/').pop()))`)
    const listIds = async () => (await invoke('questions:list', { limit: 50 })).items.map((item) => item.id)
    const userClick = async (selector) => {
      await wait('window shown', 'document.visibilityState === "visible"')
      win.focus()
      const point = await js(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: Math.round(r.right - 4), y: Math.round(r.top + r.height / 2) };
      })()`)
      win.webContents.sendInputEvent({ ...point, type: 'mouseDown', button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ ...point, type: 'mouseUp', button: 'left', clickCount: 1 })
    }
    const first = '.qed-doc > p:first-child'

    try {
      win.setContentSize(1280, 860)
      await js(`(${installPageHelpers.toString()})()`)
      await wait('bank route', '!!document.querySelector("[data-page=bank] .question-actions")')

      if (phase === 'create') {
        const figures = {}
        for (const [i, name] of ['optA', 'optB', 'optC', 'optD'].entries()) {
          const file = path.join(temp, `${name}.png`)
          figures[name] = { file, id: writePng(file, 120, 70, i + 1) }
        }
        const props = {
          q1: { grades: ['七上', '七下'], type: 'choice', difficulty: 2, tags: ['有理数', '图形选项'], score: 3, source: '自编 · 图片选项', note: '四个选项都是图片。' },
          q2: { grades: ['七下', '八上', '中考'], type: 'fill', difficulty: 4, tags: ['有理数', '平方根'], score: 4.5, source: '七下期中 · 第 12 题', note: '第一行\n第二行：多空填空。' },
          q3: { grades: ['九上', '中考'], type: 'solve', difficulty: 5, tags: ['综合', '表格题'], score: 12, source: '九上月考 · 第 25 题', note: '小问 (3) 是压轴。' }
        }
        const ids = {}

        // T020-1 / Q1: choice question with four image options.
        ids.q1 = await openNew()
        await type(first, '下列图形中，是轴对称图形的是（　　）')
        await caret(first)
        await click('A.选项组', '.qed-toolbar')
        for (const [i, name] of ['optA', 'optB', 'optC', 'optD'].entries()) {
          await caret(`.qed-doc .q-opt:nth-child(${i + 1}) p`)
          await insertImage(figures[name].file, '.qed-doc .q-opt')
        }
        await setProperties(props.q1)
        await backToDetail()

        await check('T020-4a 选项图片各存一份文件，文件名为内容 sha256', () => {
          const files = assetFiles()
          assert.deepEqual(files, Object.values(figures).map((f) => `${f.id}.png`).sort())
          return `${files.length} 个文件`
        })

        // T020-1 / Q2: fill-in with three blanks and inline formulas.
        await toBank()
        ids.q2 = await openNew()
        await type(first, '若 ')
        await addFormula('插入行内公式', 'x^{2}=4')
        await type(first, '，则 x = ')
        await click('填空横线', '.qed-toolbar')
        await type(first, ' 或 ')
        await click('填空横线', '.qed-toolbar')
        await type(first, '；')
        await addFormula('插入行内公式', '\\sqrt{9}')
        await type(first, ' 的平方根是 ')
        await click('填空横线', '.qed-toolbar')
        await type(first, '。')
        await setProperties(props.q2)
        await backToDetail()

        // T020-1 / Q3: solve with image (reused, then cropped), table, display formula, three sub-questions.
        await toBank()
        ids.q3 = await openNew()
        await type(first, '某校统计了三个班的植树数量，如下表所示，图为校园平面示意图。')
        await caret(first)
        await insertImage(figures.optA.file, '.qed-doc')
        await check('T020-4b 同一图片插入第二道题不新增文件（去重）', async () => {
          const files = assetFiles()
          assert.equal(files.length, 4, `assets 下有 ${files.length} 个文件`)
          assert.equal(files.filter((name) => name.startsWith(figures.optA.id)).length, 1)
          const src = await js(`document.querySelector('.qed-doc .ed-img img').getAttribute('src')`)
          assert.equal(src, `mathbank-asset://${figures.optA.id}`)
          return '仍为 4 个文件，第二道题引用同一 assetId'
        })
        await js(`(() => {
          const image = document.querySelector('.qed-doc .ed-img');
          const rect = image.getBoundingClientRect();
          const options = { bubbles: true, clientX: rect.left + 20, clientY: rect.top + 20 };
          image.dispatchEvent(new MouseEvent('mousedown', options));
          image.dispatchEvent(new MouseEvent('mouseup', options));
        })()`)
        await wait('crop action', `[...document.querySelectorAll('.qed-ctxbar button')].some((button) => button.textContent.includes('裁剪'))`)
        await click('裁剪', '.qed-ctxbar')
        await wait('crop dialog', `__q.imagesReady('.modal')`)
        await click('应用裁剪', '.modal')
        await wait('cropped image', `!document.querySelector('.modal') && document.querySelector('.qed-doc .ed-img img')?.getAttribute('src') !== 'mathbank-asset://${figures.optA.id}'`)
        const croppedId = (await js(`document.querySelector('.qed-doc .ed-img img').getAttribute('src')`)).replace('mathbank-asset://', '')
        await check('T020-4c 裁剪生成新资源（derivedFrom 指向原图），原图文件仍在', async () => {
          const info = await invoke('assets:getInfo', croppedId)
          assert.equal(info.derivedFrom, figures.optA.id)
          assert.ok(info.width < 120 && info.height < 70, `裁剪后 ${info.width}x${info.height}`)
          const files = assetFiles()
          assert.equal(files.length, 5)
          assert.ok(files.includes(`${figures.optA.id}.png`), '原图文件不在了')
          assert.ok(files.includes(`${croppedId}.png`), '裁剪文件不存在')
          return `新资源 ${info.width}x${info.height}，共 5 个文件`
        })
        await caret(first)
        await addFormula('插入独立公式', '\\bar{x}=\\dfrac{x_{1}+x_{2}+x_{3}}{3}')
        await caret(first)
        await click('表格', '.qed-toolbar')
        const cells = ['班级', '一班', '二班', '棵数', '18', '24']
        for (const [i, value] of cells.entries()) {
          await type(`.qed-doc tr:nth-child(${Math.floor(i / 3) + 1}) td:nth-child(${i % 3 + 1}) p`, value)
        }
        const subs = ['求三个班植树的平均数。', '补全条形统计图。', '若三班比二班多 25%，求三班棵数。']
        for (const [i, text] of subs.entries()) {
          await caret(first)
          await click('添加小问', '.qed-toolbar')
          await type(`.qed-doc .q-sub:nth-child(${i + 1}) p`, text)
        }
        await setProperties(props.q3)
        await backToDetail()

        const saved = {}
        for (const key of ['q1', 'q2', 'q3']) saved[key] = await invoke('questions:get', ids[key])
        await check('T020-1a 三道题内容结构符合要求（图片选项、多空+行内公式、表格+独立公式+3 小问）', () => {
          const { q1, q2, q3 } = saved
          const choices = nodesOfType(q1.stem.doc, 'choice')
          assert.equal(choices.length, 4)
          assert.deepEqual(choices.map((choice) => nodesOfType(choice, 'image')[0]?.attrs.assetId),
            ['optA', 'optB', 'optC', 'optD'].map((name) => figures[name].id))
          assert.equal(nodesOfType(q2.stem.doc, 'blank').length, 3)
          assert.deepEqual(nodesOfType(q2.stem.doc, 'mathInline').map((n) => n.attrs.latex), ['x^{2}=4', '\\sqrt{9}'])
          assert.equal(nodesOfType(q3.stem.doc, 'table').length, 1)
          assert.equal(nodesOfType(q3.stem.doc, 'tableCell').length, 6)
          assert.equal(nodesOfType(q3.stem.doc, 'mathBlock').length, 1)
          assert.deepEqual(nodesOfType(q3.stem.doc, 'subQuestion').map(textOf), subs)
          assert.deepEqual(nodesOfType(q3.stem.doc, 'image').map((n) => n.attrs.assetId), [croppedId])
        })
        await check('T020-1b 三道题属性均已保存（年级多选、新标签、难度、分值、来源、备注）', () => {
          for (const key of ['q1', 'q2', 'q3']) {
            const q = saved[key]
            const p = props[key]
            const gradeIds = { 七上: 'g7a', 七下: 'g7b', 八上: 'g8a', 九上: 'g9a', 中考: 'zk' }
            assert.deepEqual(
              [q.type, [...q.grades].sort(), q.difficulty, q.tags, q.defaultScore, q.sourceLabel, q.note],
              [p.type, p.grades.map((g) => gradeIds[g]).sort(), p.difficulty, p.tags, p.score, p.source, p.note], key)
          }
          return '标签：' + saved.q3.tags.join('、')
        })
        await check('T020-1c questions:listTags 含全部新建标签', async () => {
          assert.deepEqual(await invoke('questions:listTags'), [...new Set([...props.q1.tags, ...props.q2.tags, ...props.q3.tags])].sort())
        })
        await toBank()
        const order = await bankOrder()
        await check('T020-1d 列表页按最近更新在前，3 道题', async () => {
          assert.deepEqual(order, [ids.q3, ids.q2, ids.q1])
          assert.deepEqual(await listIds(), order)
        })
        writeState({ ids, saved, order, figures, croppedId, assetsAfterCreate: assetFiles() })
        assert.equal(errors.length, 0, errors.join(' | '))
        app.quit()
      } else if (phase === 'restart1') {
        const { ids, saved, order } = readState()
        await check('T020-1e 重启后三道题 questions:get 逐字段一致', async () => {
          for (const key of ['q1', 'q2', 'q3']) assert.deepEqual(await invoke('questions:get', ids[key]), saved[key], key)
        })
        await wait('bank cards', `document.querySelectorAll('.question-card').length === 3`)
        await check('T020-1f 重启后列表页顺序和数量一致', async () => {
          assert.deepEqual(await bankOrder(), order)
          assert.deepEqual(await listIds(), order)
        })
        await check('T020-1g 重启后列表卡片渲染图片、公式、表格', async () => {
          await wait('card images', `__q.imagesReady('.question-cards')`)
          const counts = await js(`[...document.querySelectorAll('.question-card-stem')].map((card) => [card.querySelectorAll('img').length, card.querySelectorAll('.katex').length, card.querySelectorAll('table').length, card.querySelectorAll('.q-sub').length, card.querySelectorAll('.blank').length])`)
          assert.deepEqual(counts, [[1, 1, 1, 3, 0], [0, 2, 0, 0, 3], [4, 0, 0, 0, 0]])
        })
        await screenshot('T020-bank-after-restart')

        // T020-2: three edit sessions on Q2, one change each, leaving to the detail page in between.
        // Q2 already has one "编辑前" version from the session that created it (empty stem).
        const sessions = []
        const q2 = ids.q2
        const initialVersions = await invoke('questions:listVersions', q2)
        const edits = [
          async () => js(`__q.set('.question-properties textarea', '会话一：改备注')`),
          async () => js(`__q.set('.question-properties .flow-grid label:nth-child(2) select', '1')`),
          async () => type(first, '（会话三补充）')
        ]
        for (const edit of edits) {
          await openEdit(q2)
          await edit()
          await backToDetail()
          sessions.push(await invoke('questions:get', q2))
        }
        const allVersions = await invoke('questions:listVersions', q2)
        const versions = allVersions.slice(0, 3)
        await check('T020-2a 3 次编辑会话 → 新增历史版本 3 条', () => {
          assert.equal(initialVersions.length, 1, '新建题第一次编辑会话应留 1 条（空白题干）')
          assert.deepEqual(allVersions.slice(3), initialVersions)
          assert.equal(allVersions.length, 4)
          assert.deepEqual(versions.map((v) => v.reason), ['edit', 'edit', 'edit'])
          assert.deepEqual(versions.map((v) => v.revision), [saved.q2.revision + 2, saved.q2.revision + 1, saved.q2.revision])
        })
        await check('T020-2b 历史版本内容依次对应各会话修改前的状态', async () => {
          const snapshots = []
          for (const v of [...versions].reverse()) snapshots.push((await invoke('questions:getVersion', q2, v.id)).snapshot)
          assert.deepEqual(snapshots, [saved.q2, sessions[0], sessions[1]])
          assert.equal(sessions[0].note, '会话一：改备注')
          assert.equal(sessions[1].difficulty, 1)
          assert.match(textOf(sessions[2].stem.doc), /会话三补充/)
          assert.deepEqual(sessions[2].stem.doc.content.length, saved.q2.stem.doc.content.length)
        })
        await openDetail(q2)
        await wait('four history rows', `document.querySelectorAll('.question-history li').length === 4`)
        // The earliest of the three session versions = the state saved in phase create.
        await js(`[...document.querySelectorAll('.question-history li')].find((li) => li.textContent.includes('版本 ${saved.q2.revision} ·')).querySelector('button:last-of-type').click()`)
        await wait('restore dialog', `!!document.querySelector('dialog[open]')`)
        const dialogTitle = await js(`document.querySelector('dialog[open]').textContent`)
        await click('确认恢复', 'dialog[open]')
        await wait('restored', `document.querySelectorAll('.question-history li').length === 5`)
        const restored = await invoke('questions:get', q2)
        await check('T020-2c 恢复三次会话中最早一版：内容回到会话一之前，多出"恢复前"版本', async () => {
          assert.match(dialogTitle, new RegExp(`版本 ${saved.q2.revision}`))
          const { revision: _r, updatedAt: _u, ...rest } = restored
          const { revision: _r0, updatedAt: _u0, ...original } = saved.q2
          assert.deepEqual(rest, original)
          assert.equal(restored.revision, sessions[2].revision + 1)
          const [latest] = await invoke('questions:listVersions', q2)
          assert.equal(latest.reason, 'restore')
          assert.deepEqual((await invoke('questions:getVersion', q2, latest.id)).snapshot, sessions[2])
          assert.match(await js(`document.querySelector('.question-history li').textContent`), /恢复前/)
        })
        await screenshot('T020-history-after-restore')

        // T020-3: soft-delete Q1 from the bank list.
        await toBank()
        await js(`document.querySelector('a[href="#/questions/${ids.q1}"]').closest('li').querySelector('.btn-danger-text').click()`)
        await click('删除题目', 'dialog[open]')
        await wait('card removed', `!document.querySelector('a[href="#/questions/${ids.q1}"]')`)
        writeState({ sessions, restored, versionsAfterRestore: await invoke('questions:listVersions', q2) })
        assert.equal(errors.length, 0, errors.join(' | '))
        app.quit()
      } else if (phase === 'restart2') {
        const { ids, saved, restored, versionsAfterRestore, figures, assetsAfterCreate } = readState()
        await check('T020-2d 重启后恢复结果仍与该版本一致，历史 5 条（含恢复前）', async () => {
          assert.deepEqual(await invoke('questions:get', ids.q2), restored)
          assert.deepEqual(await invoke('questions:listVersions', ids.q2), versionsAfterRestore)
          assert.equal(versionsAfterRestore.length, 5)
          assert.equal(versionsAfterRestore[0].reason, 'restore')
        })
        await wait('bank cards', `document.querySelectorAll('.question-card').length === 2`)
        await check('T020-3a 软删除的题重启后不在列表，get 返回 null', async () => {
          assert.deepEqual(await bankOrder(), [ids.q2, ids.q3])
          assert.deepEqual(await listIds(), [ids.q2, ids.q3])
          assert.equal(await invoke('questions:get', ids.q1), null)
          assert.deepEqual(await invoke('questions:listVersions', ids.q1), [])
        })
        await check('T020-3b 其余题不受影响，资源文件仍在磁盘', async () => {
          assert.deepEqual(await invoke('questions:get', ids.q3), saved.q3)
          assert.deepEqual(assetFiles(), assetsAfterCreate)
          assert.equal((await invoke('assets:getInfo', figures.optB.id))?.id, figures.optB.id)
        })

        // T020-5: real paste from the macOS clipboard into a new question.
        const pasteQ = await openNew()
        await type(first, '粘贴测试：')
        const para = '.qed-doc > p'
        const finderPng = path.join(temp, 'finder-copy.png')
        const finderId = writePng(finderPng, 90, 60, 5)
        const iconPng = path.join(temp, 'finder-icon.png')
        const iconId = writePng(iconPng, 64, 48, 6)
        const bitmapPng = path.join(temp, 'screenshot.png')
        writePng(bitmapPng, 80, 50, 7)
        const pasteInto = async (description, setClipboard) => {
          setClipboard()
          await caret(para)
          win.focus()
          const before = await js(`[document.querySelectorAll('.qed-doc .ed-img').length, document.querySelector('.qed-doc').textContent]`)
          win.webContents.paste()
          await sleep(300)
          await wait(`${description} pasted`, `document.querySelectorAll('.qed-doc .ed-img').length > ${before[0]} || document.querySelector('.qed-doc').textContent !== ${JSON.stringify(before[1])}`)
          await wait('images loaded', `__q.imagesReady('.qed-doc')`).catch(() => null)
          return {
            images: await js(`[...document.querySelectorAll('.qed-doc .ed-img img')].map((img) => img.getAttribute('src').replace('mathbank-asset://', ''))`),
            text: await js(`document.querySelector('.qed-doc').textContent`)
          }
        }
        let afterFinder = { images: [] }
        await check('T020-5a Finder 方式复制 png（文件 URL）后粘贴：插入图片，不是文件名', async () => {
          // AppleScript `set the clipboard to (POSIX file ...)` is what the brief prescribes.
          afterFinder = await pasteInto('furl', () => osascript('-e', `set the clipboard to (POSIX file ${JSON.stringify(finderPng)})`))
          assert.deepEqual(afterFinder.images, [finderId])
          assert.ok(!afterFinder.text.includes('finder-copy'), `编辑区出现文件名：${afterFinder.text}`)
        })
        let afterFinderLike = afterFinder
        await check('T020-5b 模拟 Finder ⌘C（文件 URL + 文件名文本 + 图标 TIFF）后粘贴：插入原文件图片', async () => {
          // Finder also puts the filename as text and the file icon as an image on the pasteboard.
          afterFinderLike = await pasteInto('finder-like', () => osascript('-l', 'JavaScript', '-e', [
            "ObjC.import('AppKit')",
            'const pb = $.NSPasteboard.generalPasteboard',
            'pb.clearContents',
            `pb.writeObjects($([$.NSURL.fileURLWithPath(${JSON.stringify(finderPng)})]))`,
            `pb.setDataForType($.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(iconPng)}).TIFFRepresentation, 'public.tiff')`,
            "pb.setStringForType('finder-copy.png', 'public.utf8-plain-text')"
          ].join(';')))
          assert.deepEqual(afterFinderLike.images, [finderId, finderId])
          assert.ok(!afterFinderLike.images.includes(iconId))
          assert.ok(!afterFinderLike.text.includes('finder-copy'), `编辑区出现文件名：${afterFinderLike.text}`)
        })
        let afterBitmap = afterFinderLike
        await check('T020-5c 只有截图位图（PNGf）时粘贴：插入图片', async () => {
          afterBitmap = await pasteInto('bitmap', () => osascript('-e', `set the clipboard to (read (POSIX file ${JSON.stringify(bitmapPng)}) as «class PNGf»)`))
          assert.equal(afterBitmap.images.length, afterFinderLike.images.length + 1)
          // Pasted blocks land right after the caret paragraph, so find the new id rather than the last one.
          const added = afterBitmap.images.filter((id) => !afterFinderLike.images.includes(id))
          assert.equal(added.length, 1, `新增资源 ${added.length} 个`)
          const info = await invoke('assets:getInfo', added[0])
          assert.deepEqual([info.mime, info.width, info.height], ['image/png', 80, 50])
          return `新资源 ${info.mime} ${info.width}x${info.height}`
        })
        await check('T020-5d 纯文字粘贴：插入文字，不插入图片', async () => {
          const afterText = await pasteInto('text', () => osascript('-e', 'set the clipboard to "MARK 纯文字粘贴"'))
          assert.equal(afterText.images.length, afterBitmap.images.length)
          assert.ok(afterText.text.includes('MARK 纯文字粘贴'))
        })
        osascript('-e', 'set the clipboard to ""')
        await screenshot('T020-paste-results')
        await check('T020-5e 粘贴结果保存后题干含图片和文字', async () => {
          await backToDetail()
          const q = await invoke('questions:get', pasteQ)
          assert.equal(nodesOfType(q.stem.doc, 'image').length, afterBitmap.images.length)
          assert.match(textOf(q.stem.doc), /MARK 纯文字粘贴/)
        })

        // T020-6: native Quit menu item (⌘Q) right after typing, before the 1 s autosave fires.
        await openEdit(ids.q3)
        await wait('editor images', `__q.imagesReady('.qed-doc')`)
        await userClick(first)
        await wait('user activation', 'navigator.userActivation.hasBeenActive')
        for (const char of 'QX9') win.webContents.sendInputEvent({ type: 'char', keyCode: char })
        await wait('typed text', `document.querySelector('.qed-doc > p:first-child').textContent.includes('QX9')`)
        assert.doesNotMatch(textOf((await invoke('questions:get', ids.q3)).stem.doc), /QX9/)
        const quitItem = (function findQuit(items) {
          for (const item of items) {
            if (item.role === 'quit') return item
            const found = item.submenu && findQuit(item.submenu.items)
            if (found) return found
          }
          return null
        })(Menu.getApplicationMenu()?.items ?? [])
        let unloadBlocked = false
        win.webContents.once('will-prevent-unload', () => { unloadBlocked = true })
        app.once('will-quit', () => {
          writeState({ quit: { reached: true, unloadBlocked, viaMenu: !!quitItem, accelerator: quitItem?.accelerator ?? null } })
        })
        // If the quit hangs (window closed but process alive), fail fast instead of waiting for the deadline.
        setTimeout(() => {
          record('T020-6a ⌘Q 后 10 秒内进程退出', false, `windows=${require('electron').BrowserWindow.getAllWindows().length}`)
          app.exit(3)
        }, 10000).unref()
        assert.equal(errors.length, 0, errors.join(' | '))
        // MenuItem.click() does nothing for native roles on macOS; ⌘Q sends terminate: to NSApp,
        // so send the same native action the Quit item is bound to.
        if (quitItem) Menu.sendActionToFirstResponder('terminate:')
        else app.quit()
      } else if (phase === 'restart3') {
        const { ids, saved, quit } = readState()
        await check('T020-6b ⌘Q 走到 will-quit（先拦下退出、保存后再退出）', () => {
          assert.ok(quit?.reached, 'will-quit 没有触发')
          assert.equal(quit.viaMenu, true, '未找到 role=quit 菜单项，退回 app.quit()')
          assert.equal(quit.unloadBlocked, true, '退出未被 beforeunload 拦下保存')
          return `菜单项 accelerator=${quit.accelerator}`
        })
        await check('T020-6c 重启后 ⌘Q 前输入的改动已保存', async () => {
          const q3 = await invoke('questions:get', ids.q3)
          assert.match(textOf(q3.stem.doc), /QX9/)
          assert.equal(q3.revision, saved.q3.revision + 1)
          const { stem: _s, revision: _r, updatedAt: _u, ...rest } = q3
          const { stem: _s0, revision: _r0, updatedAt: _u0, ...before } = saved.q3
          assert.deepEqual(rest, before)
        })
        await openDetail(ids.q3)
        await wait('detail images', `__q.imagesReady('.question-sheet')`)
        await screenshot('T020-detail-after-quit-save')
        assert.equal(errors.length, 0, errors.join(' | '))
        app.quit()
      }
    } catch (error) {
      abort(error)
    }
  })
})

app.on('will-quit', () => clearTimeout(deadline))
require(path.join(root, 'out', 'main', 'index.js'))
