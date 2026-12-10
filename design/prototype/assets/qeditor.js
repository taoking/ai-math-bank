/*
 * Question editor + formula popover (T002). Used by editor.html (full editor)
 * and review.html (inline editor inside a review card). Load after shell.js.
 *
 * Rich strings follow the shell.js rules ($...$ math, ___ blank) plus one review-only marker:
 *   ⟦ ... ⟧  wraps a doubtful piece (recognized formula, uncertain number; text or $math$). The n-th
 *            marker in a question refers to q.doubts[n] = {
 *              kind: 'formula' | 'number',
 *              note: '...'  or  notes: { doc: '...', pdf: '...' }   (wording per import route),
 *              route: 'doc' | 'pdf'   optional: the doubt only exists on that route,
 *              crop: { page, x, y, w, h }   optional: percent of a PAGES image, shown as the original }.
 *            In the editor a doubt stays yellow until the teacher clicks "已核对" or edits inside it;
 *            only then is its marker dropped when saving.
 *
 *   QEditor.ctx(q, edit, route)      rendering context; route 'doc' | 'pdf' picks active doubts/notes
 *   QEditor.rich(str, ctx)           display HTML with doubt marks
 *   QEditor.renderBody(q, route)     like Shell.renderQuestionBody, but keeps doubt marks
 *   QEditor.doubtActive(d, route), QEditor.doubtNote(d, route), QEditor.doubtLabel(d, route)
 *   QEditor.mount(el, q, opts)       editable editor. opts: { compact, route, onChange(ed) }
 *       -> { el, getQuestion(), focus(), destroy() }
 *   QEditor.openFormula(anchor, { tex, doubt, onSave(tex), onDelete() })   formula popover
 */
(function () {
  'use strict';
  const esc = Shell.esc;
  const OPT = ['A', 'B', 'C', 'D', 'E', 'F'];

  function ctx(q, edit, route) { return { doubts: (q && q.doubts) || [], n: 0, edit: !!edit, route: route || null }; }
  function doubtActive(d, route) { return !!d && (!d.route || !route || d.route === route); }
  function doubtNote(d, route) { return d ? (d.notes && (d.notes[route] || d.notes.doc)) || d.note || '' : ''; }
  function doubtLabel(d, route) {
    if (d && d.kind === 'number') return '拿不准的数字';
    return route === 'pdf' ? '低置信度公式' : '识别所得公式';
  }

  // ---------- Rendering ----------
  function blankHTML(len, edit) {
    const em = Math.max(3.5, len * 0.75);
    return edit
      ? '<span class="ed-blank" contenteditable="false" data-len="' + len + '" style="width:' + em + 'em" title="填空横线"></span>'
      : '<span class="blank" style="width:' + em + 'em"></span>';
  }
  function katexHTML(tex, display) {
    if (!window.katex) return '<code class="tex-raw">' + esc(tex) + '</code>';
    try { return window.katex.renderToString(tex, { throwOnError: true, displayMode: !!display }); }
    catch (e) { return '<span class="tex-error" title="公式无法渲染">' + esc(tex) + '</span>'; }
  }
  // Edit-mode piece: text + blanks + math atoms.
  function editPiece(s) {
    const parts = String(s).split('$');
    let out = '';
    parts.forEach(function (p, i) {
      if (i % 2 === 0) {
        out += esc(p).replace(/_{3,}/g, function (m) { return blankHTML(m.length, true); });
      } else {
        out += '<span class="ed-math" contenteditable="false" data-tex="' + esc(p) + '" tabindex="-1">' + katexHTML(p) + '</span>';
      }
    });
    return out;
  }
  function rich(str, c) {
    c = c || ctx();
    const segs = String(str).split(/⟦|⟧/);
    let out = '';
    segs.forEach(function (s, i) {
      if (i % 2 === 0) { out += c.edit ? editPiece(s) : Shell.renderInline(s); return; }
      // Doubt marker. Inactive ones (other route) render plain but keep their marker when edited.
      const idx = c.n++;
      const d = c.doubts[idx];
      const on = doubtActive(d, c.route);
      const title = on ? ' title="' + esc(doubtNote(d, c.route) || '需核对') + '"' : '';
      if (c.edit) out += '<span class="ed-doubt ' + (on ? 'doubt-on' : 'doubt-off') + '" data-doubt="' + idx + '"' + title + '>' + editPiece(s) + '</span>';
      else out += on ? '<mark class="doubt" data-doubt="' + idx + '"' + title + '>' + Shell.renderInline(s) + '</mark>' : Shell.renderInline(s);
    });
    return out;
  }
  function renderBody(q, route) {
    const c = ctx(q, false, route);
    let html = '';
    (q.stem || []).forEach(function (p) { html += '<p class="q-p">' + rich(p, c) + '</p>'; });
    if (q.options && q.options.length) {
      html += '<div class="q-opts cols-4">' + q.options.map(function (o, i) {
        return '<div class="q-opt"><span class="q-opt-label">' + OPT[i] + '.</span><span class="q-opt-body">' + rich(o, c) + '</span></div>';
      }).join('') + '</div>';
    }
    (q.subs || []).forEach(function (s) {
      html += '<div class="q-sub"><span class="q-sub-label">' + esc(s.label) + '</span><div class="q-sub-body">' +
        s.lines.map(function (l) { return '<p class="q-p">' + rich(l, c) + '</p>'; }).join('') + '</div></div>';
    });
    return html;
  }

  // ---------- Toolbar icons (page-level, stroke = currentColor) ----------
  const ICONS = {
    undo: '<path d="M7 5 3.5 8.5 7 12"/><path d="M3.5 8.5H12a4.5 4.5 0 0 1 0 9H9"/>',
    redo: '<path d="m13 5 3.5 3.5L13 12"/><path d="M16.5 8.5H8a4.5 4.5 0 0 0 0 9h3"/>',
    image: '<rect x="2.5" y="4" width="15" height="12" rx="1.5"/><circle cx="7" cy="8.5" r="1.5"/><path d="m3 15 4.5-4.5 3 3 2.5-2.5 4.5 4.5"/>',
    table: '<rect x="2.5" y="4" width="15" height="12" rx="1"/><path d="M2.5 8h15M2.5 12h15M7.5 4v12M12.5 4v12"/>',
    crop: '<path d="M5.5 2v12.5H18"/><path d="M2 5.5h12.5V18"/>',
    swap: '<path d="M4 7h11l-3-3M16 13H5l3 3"/>',
  };
  function ic(name) { return '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">' + (ICONS[name] || '') + '</svg>'; }
  function tb(cmd, label, title, extra) {
    return '<button type="button" class="qed-btn' + (extra ? ' ' + extra : '') + '" data-cmd="' + cmd + '" title="' + title + '" aria-label="' + title + '">' + label + '</button>';
  }

  // ---------- Editor ----------
  function mount(el, q, opts) {
    opts = opts || {};
    let fig = q.figure || null;
    let lastFig = fig; // figure spec to bring back when undo restores a removed figure
    const route = opts.route || null;
    const c = ctx(q, true, route);
    const doubts = (q.doubts || []).slice();

    el.classList.add('qed');
    el.classList.toggle('is-compact', !!opts.compact);
    el.innerHTML =
      '<div class="qed-toolbar" role="toolbar" aria-label="编辑工具">' +
        tb('undo', ic('undo'), '撤销（⌘Z）') + tb('redo', ic('redo'), '重做（⇧⌘Z）') + '<span class="sep"></span>' +
        tb('bold', '<b>B</b>', '加粗') + tb('italic', '<i class="serif">I</i>', '斜体') + tb('underline', '<u>U</u>', '下划线') +
        tb('superscript', 'x<sup>2</sup>', '上标') + tb('subscript', 'x<sub>2</sub>', '下标') + '<span class="sep"></span>' +
        tb('math', '<span class="serif"><i>f</i>(x)</span>行内公式', '插入行内公式', 'has-text') +
        tb('display', '<span class="serif">∑</span>独立公式', '插入独立公式（单独一行居中）', 'has-text') + '<span class="sep"></span>' +
        tb('image', ic('image') + '图片' + Shell.icon('caret', 'caret'), '图片：插入、替换、裁剪', 'has-text') +
        tb('table', ic('table') + '表格', '插入表格', 'has-text') + '<span class="sep"></span>' +
        tb('options', '<span class="serif">A.</span>选项组', '插入选项组（导出时自动排 4/2/1 列）', 'has-text') +
        tb('blank', '<span class="ul-sample"></span>填空横线', '插入填空横线', 'has-text') +
        tb('sub', '<span class="serif">(1)</span>小问', '添加小问', 'has-text') +
      '</div>' +
      '<div class="qed-doc q-body" contenteditable="true" spellcheck="false" aria-label="题干"></div>';

    const doc = el.querySelector('.qed-doc');
    let html = '';
    if (fig) html += figureBlock(fig);
    (q.stem || []).forEach(function (p) { html += '<p class="q-p">' + rich(p, c) + '</p>'; });
    if (q.options && q.options.length) html += optionsBlock(q.options, c);
    (q.subs || []).forEach(function (s) { html += subBlock(s.label, s.lines, c); });
    doc.innerHTML = html;
    Shell.hydrate(doc);

    // ----- history (snapshots; native undo does not cover our DOM changes) -----
    // A dirty flag rather than comparing HTML: option layout and KaTeX change innerHTML on their own.
    const hist = [doc.innerHTML];
    let hi = 0, typingTimer = null, typingDirty = false;
    function push() {
      clearTimeout(typingTimer);
      hist.splice(hi + 1);
      hist.push(doc.innerHTML);
      hi = hist.length - 1;
      typingDirty = false;
      updateHistButtons();
    }
    function flushTyping() { clearTimeout(typingTimer); if (typingDirty) push(); }
    function restore(i) {
      hi = i; doc.innerHTML = hist[hi]; typingDirty = false;
      fig = doc.querySelector('.qed-fig') ? lastFig : null;
      Shell.hydrate(doc); updateHistButtons(); changed(false);
    }
    function undo() { flushTyping(); if (hi > 0) restore(hi - 1); }
    function redo() { flushTyping(); if (hi < hist.length - 1) restore(hi + 1); }
    function updateHistButtons() {
      el.querySelector('[data-cmd="undo"]').disabled = hi <= 0 && !typingDirty;
      el.querySelector('[data-cmd="redo"]').disabled = hi >= hist.length - 1;
    }
    function changed(snap) {
      if (snap !== false) push();
      if (opts.onChange) opts.onChange(api);
    }
    updateHistButtons();

    doc.addEventListener('input', function () {
      // Typing inside a yellow doubt counts as the teacher handling it.
      const sel = window.getSelection();
      const node = sel.rangeCount ? sel.anchorNode : null;
      const dz = node && (node.nodeType === 1 ? node : node.parentNode).closest('.ed-doubt.doubt-on');
      if (dz && doc.contains(dz)) markChecked(dz, false);
      typingDirty = true;
      updateHistButtons();
      clearTimeout(typingTimer);
      typingTimer = setTimeout(flushTyping, 500);
      if (opts.onChange) opts.onChange(api);
    });
    doc.addEventListener('keydown', function (e) {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      e.stopPropagation(); // keep page shortcuts (A / E / arrows) out of the editor
    });

    // ----- caret tracking -----
    let lastRange = null;
    function onSel() {
      const s = window.getSelection();
      if (s.rangeCount && doc.contains(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
    }
    document.addEventListener('selectionchange', onSel);
    function insertInline(node) {
      if (lastRange && doc.contains(lastRange.startContainer)) {
        lastRange.deleteContents();
        lastRange.insertNode(node);
      } else {
        const ps = doc.querySelectorAll(':scope > .q-p');
        (ps[ps.length - 1] || doc).appendChild(node);
      }
      const r = document.createRange();
      r.setStartAfter(node); r.collapse(true);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      lastRange = r.cloneRange();
    }
    function currentBlock() {
      let n = lastRange && doc.contains(lastRange.startContainer) ? lastRange.startContainer : null;
      while (n && n.parentNode !== doc) n = n.parentNode;
      return n;
    }
    function insertBlock(node) {
      const b = currentBlock();
      if (b && b.nextSibling) doc.insertBefore(node, b.nextSibling);
      else doc.appendChild(node);
    }
    function frag(h) { const t = document.createElement('template'); t.innerHTML = h; return t.content.firstChild; }

    // ----- doubts -----
    function doubtInfo(wrap) {
      const d = wrap ? doubts[+wrap.dataset.doubt] : null;
      return d ? Object.assign({}, d, { note: doubtNote(d, route), label: doubtLabel(d, route) }) : null;
    }
    function markChecked(wrap, snap) {
      wrap.classList.remove('doubt-on');
      wrap.classList.add('is-checked');
      wrap.removeAttribute('title');
      if (snap === false) return;
      changed();
    }

    // ----- formula atoms -----
    function editMath(atom, isNew) {
      const display = atom.classList.contains('ed-display');
      const wrap = atom.closest('.ed-doubt.doubt-on');
      openFormula(atom, {
        tex: atom.dataset.tex,
        isNew: isNew,
        doubt: doubtInfo(wrap),
        onSave: function (tex) {
          atom.dataset.tex = tex;
          atom.innerHTML = katexHTML(tex, display);
          Shell.layoutOptions(doc);
          if (wrap) markChecked(wrap); else changed(); // saving from the popover = checked
        },
        onDelete: function () { atom.remove(); changed(); },
        onCancel: function () { if (isNew && !atom.dataset.tex) { atom.remove(); } },
      });
    }
    doc.addEventListener('click', function (e) {
      const atom = e.target.closest('.ed-math, .ed-display');
      if (atom && doc.contains(atom)) { editMath(atom, false); return; }
      const dz = e.target.closest('.ed-doubt.doubt-on');
      if (dz && doc.contains(dz)) {
        openDoubt(dz, doubtInfo(dz), function () { markChecked(dz); });
        return;
      }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const a = act.dataset.act;
      if (a === 'opt-add') {
        const box = act.closest('.qed-opts').querySelector('.q-opts');
        const n = box.children.length;
        if (n >= 6) { Shell.toast('最多 6 个选项'); return; }
        box.appendChild(frag(optionHTML(n, '')));
        Shell.layoutOptions(doc); changed();
      }
      if (a === 'opts-remove') { act.closest('.qed-opts').remove(); changed(); }
      if (a === 'sub-remove') { act.closest('.qed-sub').remove(); changed(); }
      if (a === 'fig-remove') {
        Shell.confirm({ title: '删除配图？', body: '配图会从这道题中移除，可用“撤销”找回。', okText: '删除', danger: true })
          .then(function (ok) { if (ok) { act.closest('.qed-fig').remove(); fig = null; changed(); } });
      }
      if (a === 'fig-replace') pickImage(true);
      if (a === 'fig-crop') cropImage();
      if (a === 'row-add' || a === 'col-add' || a === 'row-del' || a === 'col-del') tableOp(act.closest('.qed-tablewrap').querySelector('table'), a);
    });

    // ----- toolbar -----
    el.querySelector('.qed-toolbar').addEventListener('mousedown', function (e) {
      if (e.target.closest('.qed-btn')) e.preventDefault(); // keep the caret in the document
    });
    el.querySelector('.qed-toolbar').addEventListener('click', function (e) {
      const b = e.target.closest('[data-cmd]');
      if (!b) return;
      const cmd = b.dataset.cmd;
      if (cmd === 'undo') { undo(); return; }
      if (cmd === 'redo') { redo(); return; }
      if (['bold', 'italic', 'underline', 'superscript', 'subscript'].indexOf(cmd) >= 0) {
        if (lastRange) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
        document.execCommand(cmd); changed(); return;
      }
      if (cmd === 'math') {
        const atom = frag('<span class="ed-math" contenteditable="false" data-tex="" tabindex="-1"></span>');
        insertInline(atom); editMath(atom, true); return;
      }
      if (cmd === 'display') {
        const atom = frag('<div class="ed-display" contenteditable="false" data-tex=""></div>');
        insertBlock(atom); editMath(atom, true); return;
      }
      if (cmd === 'blank') { insertInline(frag(blankHTML(6, true))); changed(); return; }
      if (cmd === 'options') {
        if (doc.querySelector('.qed-opts')) { Shell.toast('这道题已有选项组'); doc.querySelector('.qed-opts .q-opt-body').focus(); return; }
        const node = frag(optionsBlock(['', '', '', ''], ctx(null, true)));
        const subs = doc.querySelector('.qed-sub');
        subs ? doc.insertBefore(node, subs) : doc.appendChild(node);
        Shell.hydrate(doc); changed(); return;
      }
      if (cmd === 'sub') {
        const subs = doc.querySelectorAll('.qed-sub');
        const last = subs.length ? subs[subs.length - 1].querySelector('.q-sub-label').textContent : '';
        const circled = '①②③④⑤⑥⑦⑧';
        const label = circled.indexOf(last) >= 0 ? circled[circled.indexOf(last) + 1] : '(' + (subs.length + 1) + ')';
        const node = frag(subBlock(label, [''], ctx(null, true)));
        doc.appendChild(node);
        node.querySelector('.q-p').focus();
        changed(); return;
      }
      if (cmd === 'table') {
        insertBlock(frag(tableBlock(2, 3))); changed(); return;
      }
      if (cmd === 'image') { imageMenu(b); return; }
    });

    function imageMenu(btn) {
      const old = document.querySelector('.qed-menu');
      if (old) { old.remove(); return; }
      const m = document.createElement('div');
      m.className = 'popover qed-menu';
      m.innerHTML =
        '<div class="pop-row" data-m="insert">' + ic('image') + '插入图片…<span class="count">也可直接粘贴截图</span></div>' +
        '<div class="pop-row' + (fig ? '' : ' is-off') + '" data-m="replace">' + ic('swap') + '替换配图…</div>' +
        '<div class="pop-row' + (fig ? '' : ' is-off') + '" data-m="crop">' + ic('crop') + '裁剪配图</div>';
      const r = btn.getBoundingClientRect();
      m.style.position = 'fixed'; m.style.left = r.left + 'px'; m.style.top = (r.bottom + 4) + 'px';
      document.body.appendChild(m);
      function close(e) { if (!e || !m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', close, true); } }
      setTimeout(function () { document.addEventListener('mousedown', close, true); });
      m.addEventListener('click', function (e) {
        const row = e.target.closest('[data-m]');
        if (!row || row.classList.contains('is-off')) return;
        close();
        if (row.dataset.m === 'insert') pickImage(false);
        if (row.dataset.m === 'replace') pickImage(true);
        if (row.dataset.m === 'crop') cropImage();
      });
    }
    function pickImage(replace) {
      // Prototype: pretend the teacher picked an image file.
      const spec = { kind: 'numberline', min: -4, max: 3, points: [{ x: -2, bottom: 'a' }, { x: 0, bottom: '0' }, { x: 2, bottom: 'b' }] };
      const old = doc.querySelector('.qed-fig');
      const node = frag(figureBlock(spec));
      if (old) old.replaceWith(node); else doc.insertBefore(node, doc.firstChild);
      fig = lastFig = spec;
      changed();
      Shell.toast(replace && old ? '已替换配图（原型以示意图代替所选文件）' : '已插入图片（原型以示意图代替所选文件）');
    }
    function cropImage() {
      if (!fig) return;
      Shell.modal({
        title: '裁剪配图',
        body: '<p>拖动虚线框四角调整保留区域，原图保留，可随时恢复。</p>' +
          '<div class="crop-stage"><div class="crop-img">' + Shell.figure(fig) + '</div>' +
          '<div class="crop-box"><i></i><i></i><i></i><i></i></div></div>',
        okText: '应用裁剪',
        onOk: function () { Shell.toast('已裁剪配图'); changed(); },
      });
      const box = document.querySelector('.modal-back:last-child .crop-box');
      if (box) dragBox(box);
    }
    function tableOp(t, a) {
      const rows = t.rows.length, cols = t.rows[0].cells.length;
      if (a === 'row-add') { const r = t.insertRow(); for (let i = 0; i < cols; i++) r.insertCell().innerHTML = '<br>'; }
      if (a === 'col-add') { for (let i = 0; i < rows; i++) t.rows[i].insertCell().innerHTML = '<br>'; }
      if (a === 'row-del' && rows > 1) t.deleteRow(rows - 1);
      if (a === 'col-del' && cols > 1) for (let i = 0; i < rows; i++) t.rows[i].deleteCell(cols - 1);
      changed();
    }

    // ----- serialize back to question data (for preview / saving) -----
    function lineOf(node) {
      let s = '';
      node.childNodes.forEach(function (n) {
        if (n.nodeType === 3) { s += n.nodeValue; return; }
        if (n.nodeType !== 1) return;
        if (n.classList.contains('ed-math')) { s += '$' + n.dataset.tex + '$'; return; }
        if (n.classList.contains('ed-doubt')) {
          // Unchecked doubts (active or for another route) keep their marker; checked ones are dropped.
          if (n.classList.contains('is-checked')) { s += lineOf(n); return; }
          const d = doubts[+n.dataset.doubt];
          const inner = lineOf(n);
          if (!inner || !d) { s += inner; return; }
          outDoubts.push(d);
          s += '⟦' + inner + '⟧';
          return;
        }
        if (n.classList.contains('ed-blank')) { s += new Array(+n.dataset.len + 1).join('_'); return; }
        if (n.tagName === 'BR') return;
        s += lineOf(n);
      });
      return s.replace(/ /g, ' ');
    }
    let outDoubts = [];
    function getQuestion() {
      outDoubts = [];
      const out = Object.assign({}, q, { stem: [], options: undefined, subs: undefined, figure: fig || undefined });
      doc.childNodes.forEach(function (n) {
        if (n.nodeType !== 1) { if (n.nodeType === 3 && n.nodeValue.trim()) out.stem.push(n.nodeValue.trim()); return; }
        if (n.classList.contains('q-p')) { const l = lineOf(n); if (l.trim()) out.stem.push(l); }
        else if (n.classList.contains('ed-display')) out.stem.push('$\\displaystyle ' + n.dataset.tex + '$');
        else if (n.classList.contains('qed-opts')) out.options = Array.from(n.querySelectorAll('.q-opt-body')).map(lineOf);
        else if (n.classList.contains('qed-sub')) {
          (out.subs = out.subs || []).push({
            label: n.querySelector('.q-sub-label').textContent,
            lines: Array.from(n.querySelectorAll('.q-sub-body .q-p')).map(lineOf),
          });
        } else if (n.classList.contains('qed-tablewrap')) out.stem.push('（表格）');
      });
      out.doubts = outDoubts.slice();
      return out;
    }

    const api = {
      el: el,
      getQuestion: getQuestion,
      focus: function () { doc.focus(); },
      destroy: function () { document.removeEventListener('selectionchange', onSel); closeFormula(); },
    };
    return api;
  }

  function figureBlock(spec) {
    return '<figure class="qed-fig" contenteditable="false">' + Shell.figure(spec) +
      '<span class="qed-fig-bar">' +
        '<button type="button" class="btn btn-ghost" data-act="fig-replace">' + ic('swap') + '替换</button>' +
        '<button type="button" class="btn btn-ghost" data-act="fig-crop">' + ic('crop') + '裁剪</button>' +
        '<button type="button" class="btn btn-ghost btn-danger-text" data-act="fig-remove">删除</button>' +
      '</span><span class="qed-fig-resize" title="拖动缩放"></span></figure>';
  }
  function optionHTML(i, body) {
    return '<div class="q-opt"><span class="q-opt-label" contenteditable="false">' + OPT[i] + '.</span><span class="q-opt-body" contenteditable="true">' + body + '</span></div>';
  }
  function optionsBlock(list, c) {
    return '<div class="qed-opts" contenteditable="false">' +
      '<div class="q-opts cols-4">' + list.map(function (o, i) { return optionHTML(i, rich(o, c)); }).join('') + '</div>' +
      '<span class="qed-block-bar"><span class="qed-hint">选项组 · 导出时按长度自动排 4/2/1 列</span>' +
        '<button type="button" class="btn btn-ghost" data-act="opt-add">+ 选项</button>' +
        '<button type="button" class="btn btn-ghost btn-danger-text" data-act="opts-remove">移除选项组</button></span>' +
    '</div>';
  }
  function subBlock(label, lines, c) {
    return '<div class="q-sub qed-sub"><span class="q-sub-label" contenteditable="false">' + esc(label) + '</span>' +
      '<div class="q-sub-body">' + lines.map(function (l) { return '<p class="q-p">' + (rich(l, c) || '<br>') + '</p>'; }).join('') + '</div>' +
      '<button type="button" class="icon-btn sm qed-sub-x" contenteditable="false" data-act="sub-remove" aria-label="删除这一小问" title="删除这一小问">' + Shell.icon('close') + '</button></div>';
  }
  function tableBlock(r, cN) {
    let t = '<table class="qed-table"><tbody>';
    for (let i = 0; i < r; i++) { t += '<tr>'; for (let j = 0; j < cN; j++) t += '<td><br></td>'; t += '</tr>'; }
    return '<div class="qed-tablewrap">' + t + '</tbody></table>' +
      '<span class="qed-block-bar" contenteditable="false"><span class="qed-hint">表格</span>' +
      '<button type="button" class="btn btn-ghost" data-act="row-add">+ 行</button><button type="button" class="btn btn-ghost" data-act="col-add">+ 列</button>' +
      '<button type="button" class="btn btn-ghost" data-act="row-del">− 行</button><button type="button" class="btn btn-ghost" data-act="col-del">− 列</button></span></div>';
  }
  function dragBox(box) {
    let sx, sy, ox, oy;
    box.addEventListener('pointerdown', function (e) {
      sx = e.clientX; sy = e.clientY; ox = box.offsetLeft; oy = box.offsetTop;
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener('pointermove', function (e) {
      if (sx == null) return;
      box.style.left = (ox + e.clientX - sx) + 'px'; box.style.top = (oy + e.clientY - sy) + 'px';
    });
    box.addEventListener('pointerup', function () { sx = null; });
  }

  // ---------- Formula popover ----------
  const KEYS = {
    '常用': [['\\frac{□}{□}', '\\frac{a}{b}'], ['□^{□}', 'x^{n}'], ['□_{□}', 'x_{1}'], ['\\sqrt{□}', '\\sqrt{x}'], ['\\left|□\\right|', '|x|'],
      ['\\left(□\\right)', '(\\,)'], ['\\left[□\\right]', '[\\,]'], ['\\dfrac{□}{□}', '\\dfrac{a}{b}'], ['\\sqrt[□]{□}', '\\sqrt[3]{x}'], ['\\overline{□}', '\\overline{ab}']],
    '运算': [['+', '+'], ['-', '-'], ['\\times', '\\times'], ['\\div', '\\div'], ['\\pm', '\\pm'], ['\\cdot', '\\cdot'], ['=', '='], ['\\approx', '\\approx'], ['\\%', '\\%'], ['^{\\circ}', '{}^{\\circ}']],
    '关系': [['<', '<'], ['>', '>'], ['\\le', '\\le'], ['\\ge', '\\ge'], ['\\ne', '\\ne'], ['\\parallel', '\\parallel'], ['\\perp', '\\perp'], ['\\angle', '\\angle'], ['\\triangle', '\\triangle'], ['\\cong', '\\cong']],
    '字母': [['\\pi', '\\pi'], ['\\alpha', '\\alpha'], ['\\beta', '\\beta'], ['\\theta', '\\theta'], ['\\Delta', '\\Delta'], ['x', 'x'], ['y', 'y'], ['a', 'a'], ['b', 'b'], ['n', 'n']],
  };
  let pop = null, popOpts = null;
  function closeFormula(saved) {
    if (!pop) return;
    if (!saved && popOpts && popOpts.onCancel) popOpts.onCancel();
    pop.remove(); pop = null;
    document.removeEventListener('mousedown', outside, true);
    if (popOpts && popOpts.anchor) popOpts.anchor.classList.remove('is-editing');
    popOpts = null;
  }
  function outside(e) {
    if (pop && !pop.contains(e.target) && !e.target.closest('.modal-back')) closeFormula();
  }
  function openFormula(anchor, o) {
    closeFormula();
    popOpts = Object.assign({ anchor: anchor }, o);
    anchor.classList.add('is-editing');
    const d = o.doubt;
    const kind = d ? (d.label || doubtLabel(d)) : '';
    pop = document.createElement('div');
    pop.className = 'fx-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '编辑公式');
    pop.innerHTML =
      '<div class="fx-head">' +
        '<div class="segmented" role="group" aria-label="编辑方式"><button type="button" data-mode="visual" aria-pressed="true">可视化</button><button type="button" data-mode="latex" aria-pressed="false">LaTeX 源码</button></div>' +
        '<span class="fx-title">' + (o.isNew ? '插入公式' : '编辑公式') + '</span>' +
        '<button type="button" class="icon-btn sm" data-x aria-label="关闭">' + Shell.icon('close') + '</button>' +
      '</div>' +
      (d ? '<div class="fx-origin"><span class="fx-origin-k">' + kind + '</span><span class="fx-origin-note">' + esc(d.note || '') + '</span>' +
        (d.crop && window.PAGES ? '<span class="fx-origin-img"><span class="fx-origin-cap">原文</span>' + PAGES.crop(d.crop.page, d.crop, 150) + '</span>' : '') + '</div>' : '') +
      '<div class="fx-field" tabindex="0" aria-label="公式预览"><div class="fx-preview"></div></div>' +
      '<div class="fx-srcline" title="点击切换到 LaTeX 源码"><code></code></div>' +
      '<textarea class="fx-src input" rows="3" spellcheck="false" aria-label="LaTeX 源码"></textarea>' +
      '<p class="fx-msg" role="status"></p>' +
      '<div class="fx-kb">' +
        '<div class="fx-kb-tabs" role="tablist">' + Object.keys(KEYS).map(function (k, i) {
          return '<button type="button" role="tab" aria-selected="' + (i === 0) + '" data-tab="' + k + '">' + k + '</button>';
        }).join('') + '<span class="fx-kb-note">正式版为 MathLive 可视化键盘</span></div>' +
        '<div class="fx-keys"></div>' +
      '</div>' +
      '<div class="fx-foot">' +
        (o.isNew ? '' : '<button type="button" class="btn btn-ghost btn-danger-text" data-del>删除公式</button>') +
        '<span class="fx-spacer"></span>' +
        '<button type="button" class="btn btn-ghost" data-cancel>取消</button>' +
        '<button type="button" class="btn btn-primary" data-ok>' + (d ? '核对无误，确定' : '确定') + '</button>' +
      '</div>';
    document.body.appendChild(pop);

    const src = pop.querySelector('.fx-src');
    const prev = pop.querySelector('.fx-preview');
    const msg = pop.querySelector('.fx-msg');
    const line = pop.querySelector('.fx-srcline code');
    src.value = o.tex || '';
    src.setSelectionRange(src.value.length, src.value.length);
    function update() {
      const tex = src.value.trim();
      line.textContent = tex || '（空）';
      if (!tex) { prev.innerHTML = '<span class="fx-empty">点下方按键或切换到 LaTeX 源码输入</span>'; msg.textContent = ''; pop.classList.remove('has-error'); return; }
      if (!window.katex) { prev.innerHTML = '<code class="tex-raw">' + esc(tex) + '</code>'; msg.textContent = '公式库未加载，暂以源码显示'; return; }
      try {
        prev.innerHTML = window.katex.renderToString(tex, { throwOnError: true, displayMode: true });
        msg.textContent = ''; pop.classList.remove('has-error');
      } catch (e) {
        msg.textContent = '公式有误：' + String(e.message || e).replace(/^KaTeX parse error:\s*/, '');
        pop.classList.add('has-error');
      }
    }
    function setMode(m) {
      pop.dataset.mode = m;
      pop.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === m)); });
      if (m === 'latex') src.focus(); else pop.querySelector('.fx-field').focus();
      place();
    }
    function renderKeys(tab) {
      pop.querySelector('.fx-keys').innerHTML = KEYS[tab].map(function (k) {
        let face;
        try { face = window.katex ? window.katex.renderToString(k[1], { throwOnError: true }) : esc(k[1]); } catch (e) { face = esc(k[1]); }
        return '<button type="button" class="fx-key" data-ins="' + esc(k[0]) + '" title="' + esc(k[0].replace(/□/g, '')) + '">' + face + '</button>';
      }).join('');
      pop.querySelectorAll('.fx-kb-tabs [data-tab]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === tab)); });
    }
    function insert(snippet) {
      // □ marks a slot; the caret lands in the first slot.
      const s = src.selectionStart, e = src.selectionEnd;
      const text = snippet.replace(/□/g, '');
      const first = snippet.indexOf('□');
      src.value = src.value.slice(0, s) + text + src.value.slice(e);
      const caret = s + (first >= 0 ? first : text.length);
      src.setSelectionRange(caret, caret);
      update();
    }
    function place() {
      const r = anchor.getBoundingClientRect();
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      let left = Math.min(Math.max(12, r.left), window.innerWidth - pw - 12);
      let top = r.bottom + 8;
      if (top + ph > window.innerHeight - 12) top = Math.max(12, r.top - ph - 8);
      pop.style.left = left + 'px'; pop.style.top = top + 'px';
    }

    pop.querySelectorAll('[data-mode]').forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.mode); }); });
    pop.querySelector('.fx-srcline').addEventListener('click', function () { setMode('latex'); });
    pop.querySelector('.fx-kb-tabs').addEventListener('click', function (e) { const t = e.target.closest('[data-tab]'); if (t) renderKeys(t.dataset.tab); });
    pop.querySelector('.fx-keys').addEventListener('mousedown', function (e) { e.preventDefault(); });
    pop.querySelector('.fx-keys').addEventListener('click', function (e) { const k = e.target.closest('[data-ins]'); if (k) insert(k.dataset.ins); });
    src.addEventListener('input', update);
    pop.querySelector('.fx-field').addEventListener('keydown', function (e) {
      // Visual mode accepts plain typing as a simple stand-in for MathLive.
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); insert(e.key); }
      if (e.key === 'Backspace') { e.preventDefault(); const s = src.selectionStart; if (s > 0) { src.value = src.value.slice(0, s - 1) + src.value.slice(src.selectionEnd); src.setSelectionRange(s - 1, s - 1); update(); } }
    });
    pop.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') closeFormula();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) pop.querySelector('[data-ok]').click();
    });
    pop.querySelector('[data-x]').addEventListener('click', function () { closeFormula(); });
    pop.querySelector('[data-cancel]').addEventListener('click', function () { closeFormula(); });
    const del = pop.querySelector('[data-del]');
    if (del) del.addEventListener('click', function () { const f = popOpts.onDelete; closeFormula(true); if (f) f(); });
    pop.querySelector('[data-ok]').addEventListener('click', function () {
      const tex = src.value.trim();
      if (!tex) { msg.textContent = '公式为空。不需要的话点“取消”或“删除公式”。'; return; }
      if (pop.classList.contains('has-error')) { msg.textContent = '公式有误，修正后再确定。'; return; }
      const f = popOpts.onSave; closeFormula(true); if (f) f(tex);
    });

    renderKeys('常用');
    update();
    pop.dataset.mode = 'visual';
    place();
    pop.querySelector('.fx-field').focus();
    setTimeout(function () { document.addEventListener('mousedown', outside, true); });
  }

  // Small popover for a doubt on plain text (e.g. a number): compare with the original, then confirm.
  function openDoubt(anchor, d, onOk) {
    closeFormula();
    popOpts = { anchor: anchor };
    anchor.classList.add('is-editing');
    pop = document.createElement('div');
    pop.className = 'fx-pop fx-doubt';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '核对疑点');
    pop.innerHTML =
      '<div class="fx-origin"><span class="fx-origin-k">' + esc(d ? d.label : '需核对') + '</span><span class="fx-origin-note">' + esc(d ? d.note : '') + '</span>' +
        (d && d.crop && window.PAGES ? '<span class="fx-origin-img"><span class="fx-origin-cap">原文</span>' + PAGES.crop(d.crop.page, d.crop, 150) + '</span>' : '') + '</div>' +
      '<p class="fx-msg">内容不对就直接在题目里改，改过的地方不再标黄；内容没问题点“已核对”。</p>' +
      '<div class="fx-foot"><span class="fx-spacer"></span>' +
        '<button type="button" class="btn btn-ghost" data-cancel>继续修改</button>' +
        '<button type="button" class="btn btn-primary" data-ok>已核对</button></div>';
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.min(Math.max(12, r.left), window.innerWidth - pop.offsetWidth - 12) + 'px';
    pop.style.top = (r.bottom + pop.offsetHeight + 20 > window.innerHeight ? Math.max(12, r.top - pop.offsetHeight - 8) : r.bottom + 8) + 'px';
    pop.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') closeFormula(); });
    pop.querySelector('[data-cancel]').addEventListener('click', function () { closeFormula(); });
    pop.querySelector('[data-ok]').addEventListener('click', function () { closeFormula(true); onOk(); });
    pop.querySelector('[data-ok]').focus();
    setTimeout(function () { document.addEventListener('mousedown', outside, true); });
  }

  window.QEditor = {
    ctx: ctx, rich: rich, renderBody: renderBody, doubtActive: doubtActive, doubtNote: doubtNote, doubtLabel: doubtLabel,
    mount: mount, openFormula: openFormula, closeFormula: closeFormula,
  };
})();
