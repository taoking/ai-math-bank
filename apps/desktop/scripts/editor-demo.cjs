/**
 * Editor demo check (T018; not part of `npm run check`; needs a display).
 *
 * Usage: npm run build && npx electron scripts/editor-demo.cjs
 *
 * Same launch as scripts/smoke.cjs (built main process, fresh userData under
 * $SMOKE_OUT_DIR, default out/smoke/), but opens the hidden editor demo page
 * (#/dev/editor) and:
 *   1. waits for the sample question to render (KaTeX in editor and view,
 *      choice columns laid out, figure loaded);
 *   2. drives the toolbar and context bar (table rows/columns, choice group,
 *      blank, sub-question, undo, formula popover with MathLive) and checks
 *      the content JSON after each step;
 *   3. prints how MathLive serializes the design §8.4 symbols;
 *   4. saves editor-light.png (formula popover open) and editor-dark.png.
 * Any renderer console error (CSP violations included) fails the run.
 * Exit code 0 = all checks passed.
 */
// Step checks are serialized and run in the page, where the helper object __t exists.
/* global __t */
const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')

const root = path.resolve(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const outDir = path.resolve(process.env.SMOKE_OUT_DIR || path.join(root, 'out', 'smoke'))
const TIMEOUT_MS = 45000

app.setName(pkg.productName || pkg.name)
const userData = path.join(outDir, 'userData-editor')
fs.rmSync(userData, { recursive: true, force: true })
fs.mkdirSync(userData, { recursive: true })
app.setPath('userData', userData)

function fail(message) {
  console.error(`[editor] FAIL: ${message}`)
  app.exit(1)
}
const timer = setTimeout(() => fail(`timed out after ${TIMEOUT_MS} ms`), TIMEOUT_MS)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Page-side helpers, installed once.
const HELPERS = `(() => {
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const button = (text, scope = '.qed') => qa(scope + ' button').find((b) => !b.disabled && [b.textContent.replace(/\\s+/g, ' ').trim(), b.getAttribute('aria-label') || ''].some((s) => s && s.startsWith(text)));
  window.__t = {
    json() {
      return JSON.parse(q('pre.dev-json').textContent);
    },
    async click(text, scope) {
      let b = button(text, scope);
      for (let i = 0; !b && i < 40; i++) { await new Promise((r) => setTimeout(r, 50)); b = button(text, scope); }
      if (!b) throw new Error('button not found or disabled: ' + text);
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      b.click();
    },
    has(text, scope) { return !!button(text, scope); },
    /** Put the caret inside the element matched by selector (at the end of its text). */
    caret(selector) {
      const el = q(selector);
      if (!el) throw new Error('no element ' + selector);
      q('.qed-doc').focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    },
    count(type, node) {
      let n = 0;
      const walk = (x) => { if (x.type === type) n++; (x.content || []).forEach(walk); };
      walk(node);
      return n;
    },
    find(type, node) {
      let hit = null;
      const walk = (x) => { if (!hit && x.type === type) hit = x; (x.content || []).forEach(walk); };
      walk(node);
      return hit;
    },
  };
  return true;
})()`

app.on('browser-window-created', (_event, win) => {
  const errors = []
  win.webContents.on('console-message', (details) => {
    console.log(`[renderer:${details.level}] ${details.message}`)
    if (details.level === 'error') errors.push(details.message)
  })
  win.webContents.once('did-finish-load', async () => {
    const js = (code) => win.webContents.executeJavaScript(code)
    const waitFor = async (what, code, ms = 10000) => {
      const end = Date.now() + ms
      for (;;) {
        const v = await js(code)
        if (v) return v
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
        await sleep(80)
      }
    }
    const step = async (name, code, check) => {
      await js(`(async () => { ${code} })()`)
      await sleep(120)
      const doc = (await js('__t.json()')).doc
      const ok = await js(`(${check})(${JSON.stringify(doc)})`)
      if (!ok) throw new Error(`step "${name}" failed`)
      console.log(`[editor] ok: ${name}`)
    }
    try {
      win.setContentSize(1440, 900)
      await waitFor('demo route', `(() => { if (location.hash !== '#/dev/editor') { location.hash = '#/dev/editor'; return false; } return !!document.querySelector('[data-testid="editor-demo"] .qed-doc'); })()`)
      await waitFor('sample rendered', `(() => {
        const ed = document.querySelectorAll('.qed-doc .ed-math .katex').length;
        const view = document.querySelectorAll('.q-view .q-math .katex').length;
        const img = document.querySelector('.qed-doc .ed-img img');
        const cols = document.querySelector('.q-view .q-choices')?.dataset.cols;
        return ed > 10 && view > 10 && img && img.complete && img.naturalWidth > 0 && cols ? { ed, view, cols } : null;
      })()`)
      await js(HELPERS)
      await js(`__t.click('展开', '.dev-side')`)
      await waitFor('JSON panel', `!!document.querySelector('pre.dev-json')`)
      await js('document.fonts.ready.then(() => true)')
      const layout = await js(`({ editor: document.querySelector('.qed-doc .q-choices').dataset.cols, view: document.querySelector('.q-view .q-choices').dataset.cols, katexFont: document.fonts.check('16px KaTeX_Main') })`)
      console.log(`[editor] sample rendered; choice columns ${JSON.stringify(layout)}`)
      if (!layout.katexFont) throw new Error('KaTeX fonts not loaded')

      await step('table: insert after first paragraph', `__t.caret('.qed-doc > p'); await __t.click('表格')`, (d) => d.content[1].type === 'table')
      await step('table: + row, + column', `await __t.click('+ 行'); await __t.click('+ 列')`, (d) => d.content[1].content.length === 3 && d.content[1].content[0].content.length === 4)
      await step('table: − row, − column', `await __t.click('− 行'); await __t.click('− 列')`, (d) => d.content[1].content.length === 2 && d.content[1].content[0].content.length === 3)
      await step('table: delete', `await __t.click('删除表格')`, (d) => d.content[1].type === 'image')
      await step('blank: insert at caret', `__t.caret('.qed-doc > p'); await __t.click('填空横线')`, (d) => d.content[0].content.some((n) => n.type === 'blank'))
      await step('choices: + option in group', `__t.caret('.qed-doc .q-opt .q-opt-body > p'); await __t.click('+ 选项')`, (d) => __t.find('choices', d).content.length === 5)
      await step('choices: − current option', `await __t.click('− 当前选项')`, (d) => __t.find('choices', d).content.length === 4)
      await step('sub-question: add after (2)', `__t.caret('.qed-doc .q-sub:last-child .q-sub-body > p'); await __t.click('+ 小问')`, (d) => __t.find('subQuestions', d).content.length === 3)
      await step('undo', `await __t.click('撤销')`, (d) => __t.find('subQuestions', d).content.length === 2)
      await step('choice group: insert new group', `__t.caret('.qed-doc > p'); await __t.click('A.选项组', '.qed-toolbar')`, (d) => __t.count('choices', d) === 2)

      // Images: paste a screenshot, resize with the corner handle, crop.
      await step(
        'image: paste a screenshot',
        `__t.caret('.qed-doc > p');
         const c = document.createElement('canvas'); c.width = 120; c.height = 60;
         const g = c.getContext('2d'); g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--c-sheet-ink'); g.fillRect(10, 10, 100, 40);
         const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
         const dt = new DataTransfer(); dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
         document.querySelector('.qed-doc').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
         await new Promise((r) => setTimeout(r, 300));`,
        (d) => d.content[1].type === 'image' && d.content[1].attrs.width === null && __t.count('image', d) === 2
      )
      await step(
        'image: resize with the handle',
        `const fig = document.querySelectorAll('.qed-doc .ed-img')[0]; const h = fig.querySelector('.ed-img-resize');
         const r = h.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, pointerId: 1, clientY: r.top };
         h.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: r.left }));
         h.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: r.left + 60 }));
         h.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: r.left + 60 }));`,
        (d) => d.content[1].type === 'image' && d.content[1].attrs.width >= 170 && d.content[1].attrs.width <= 190
      )
      const img0 = await js(`__t.json().doc.content[1].attrs`)
      await step(
        'image: crop makes a new asset with a scaled width',
        `const fig = document.querySelectorAll('.qed-doc .ed-img')[0]; const b = fig.getBoundingClientRect();
         fig.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: b.left + 20, clientY: b.top + 20 }));
         fig.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: b.left + 20, clientY: b.top + 20 }));
         await __t.click('裁剪…', '.qed-ctxbar');
         await __t.click('应用裁剪', '.modal');
         for (let i = 0; i < 40 && document.querySelector('.modal'); i++) await new Promise((r) => setTimeout(r, 50));`,
        `(d) => d.content[1].attrs.assetId !== ${JSON.stringify(img0.assetId)} && d.content[1].attrs.width === Math.round(${img0.width} * 0.9)`
      )
      await step('image: undo the pasted image', `for (let i = 0; i < 6 && __t.count('image', __t.json().doc) > 1; i++) { await __t.click('撤销'); await new Promise((r) => setTimeout(r, 120)); }`, (d) => __t.count('image', d) === 1)
      await step(
        'paste: Word-style text with a picture pastes as text',
        `__t.caret('.qed-doc > p');
         const c = document.createElement('canvas'); c.width = 20; c.height = 20;
         const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
         const dt = new DataTransfer(); dt.setData('text/plain', '粘贴文字'); dt.setData('text/html', '<p>粘贴文字</p>');
         dt.items.add(new File([blob], 'range.png', { type: 'image/png' }));
         document.querySelector('.qed-doc').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
         await new Promise((r) => setTimeout(r, 300));`,
        (d) => __t.count('image', d) === 1 && JSON.stringify(d).includes('粘贴文字')
      )
      await step(
        'marks: bold over a line with formulas marks only text',
        `const p = document.querySelector('.qed-doc > p'); p.closest('.qed-doc').focus();
         const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
         document.dispatchEvent(new Event('selectionchange')); await new Promise((r) => setTimeout(r, 50));
         await __t.click('加粗');`,
        (d) => {
          const inl = d.content[0].content
          return inl.some((n) => n.type === 'text' && n.marks) && inl.filter((n) => n.type !== 'text').every((n) => !n.marks)
        }
      )

      // Formula popover: open the |a| = 2 formula, edit it in MathLive, save.
      await js(`document.querySelectorAll('.qed-doc > p .ed-math')[4].click()`)
      await waitFor('MathLive field', `!!document.querySelector('.fx-pop math-field')`)
      const before = await js(`document.querySelector('.fx-pop math-field').getValue('latex-without-placeholders')`)
      console.log(`[editor] MathLive loaded the formula as: ${before}`)
      await step(
        'formula: edit in MathLive and save',
        `const mf = document.querySelector('.fx-pop math-field'); mf.executeCommand('moveToMathfieldEnd'); mf.insert('+1'); mf.dispatchEvent(new Event('input')); await __t.click('确定', '.fx-pop');`,
        (d) => JSON.stringify(d).includes('+1')
      )

      // How MathLive writes the §8.4 symbols (typed as LaTeX and as Unicode).
      await js(`document.querySelectorAll('.qed-doc > p .ed-math')[0].click()`)
      await waitFor('MathLive field', `!!document.querySelector('.fx-pop math-field')`)
      const probe = await js(`(() => {
        const mf = document.querySelector('.fx-pop math-field');
        const out = {};
        for (const tex of ['30^{\\\\circ}', '30\\\\degree', '\\\\cong', '\\\\perp', '\\\\angle A', '\\\\triangle ABC', '\\\\parallel', '\\\\backsim', '\\\\overset{\\\\frown}{AB}', '\\\\left|a\\\\right|', '|a|', '\\\\frac12', '\\\\dfrac{1}{2}']) {
          mf.value = tex; out['set ' + tex] = mf.getValue('latex-without-placeholders');
        }
        for (const ch of ['°', '≌', '≅', '⊥', '∠', '△', '∥', '∽', '|a|', '1/2']) {
          mf.value = ''; mf.executeCommand(['typedText', ch]); out['typed ' + ch] = mf.getValue('latex-without-placeholders');
        }
        return out;
      })()`)
      for (const [k, v] of Object.entries(probe)) console.log(`[editor] mathlive ${k}  ->  ${v}`)
      await js(`__t.click('取消', '.fx-pop')`)

      // Validate the stored node, not just the MathLive serialization.
      await js(`document.querySelectorAll('.qed-doc > p .ed-math')[0].click()`)
      await waitFor('MathLive field', `!!document.querySelector('.fx-pop math-field')`)
      await step(
        'formula: normalize MathLive degree and fraction on save',
        `const mf = document.querySelector('.fx-pop math-field');
         mf.value = '\\\\frac12+30\\\\degree'; mf.dispatchEvent(new Event('input'));
         await __t.click('确定', '.fx-pop');`,
        (d) => __t.find('mathInline', d).attrs.latex === '\\frac{1}{2}+30^{\\circ}'
      )

      // Screenshots: restore the sample, light with the popover open, then dark.
      await js(`__t.click('恢复示例题', '.dev-head')`)
      await sleep(300)
      await js(`document.querySelectorAll('.qed-doc > p .ed-math')[5].click()`)
      await waitFor('MathLive field', `!!document.querySelector('.fx-pop math-field')`)
      await sleep(400)
      fs.writeFileSync(path.join(outDir, 'editor-light.png'), (await win.webContents.capturePage()).toPNG())
      await js(`__t.click('取消', '.fx-pop')`)
      await js(`__t.click('深色', '.dev-head')`)
      await js(`(() => { const img = document.querySelector('.qed-doc .ed-img'); img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: img.getBoundingClientRect().left + 20, clientY: img.getBoundingClientRect().top + 20 })); img.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()`)
      await sleep(400)
      fs.writeFileSync(path.join(outDir, 'editor-dark.png'), (await win.webContents.capturePage()).toPNG())
      console.log(`[editor] screenshots: ${path.join(outDir, 'editor-light.png')}, editor-dark.png`)

      if (errors.length) throw new Error(`renderer console errors: ${errors.join(' | ')}`)
      clearTimeout(timer)
      app.quit()
    } catch (err) {
      fail(String(err && err.stack ? err.stack : err))
    }
  })
})

if (!app.requestSingleInstanceLock()) fail('could not get the single-instance lock')
else require(path.join(root, 'out', 'main', 'index.js'))
