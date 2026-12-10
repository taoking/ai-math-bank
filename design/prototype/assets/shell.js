/*
 * Shared shell for all prototype pages:
 *   - theme (light/dark, persisted)
 *   - sidebar navigation + topbar + basket button
 *   - basket drawer (add/remove, drag reorder, type counts, create paper)
 *   - question rendering helpers (inline KaTeX, blanks, options auto layout, SVG figures)
 *   - toast / modal helpers, prototype demo-state switch
 *
 * ===== 1. Page setup =====
 * <head>, in this order:
 *   katex.min.css + katex.min.js (defer)   cdn.jsdelivr.net/npm/katex@0.16.11
 *   assets/tokens.css, assets/base.css
 *   assets/mock-data.js                     (defines window.MOCK)
 *   assets/shell.js                         (not deferred: sets theme before first paint)
 * <body data-page="<nav key>" data-title="<topbar title>">
 *   <div class="app"><div class="workspace">
 *     [optional] <div class="topbar-center">...</div>   moved into the topbar (search etc.)
 *     <main class="page">...</main>
 *   </div></div>
 *   <script> Shell.ready(function () { ...page code... }); </script>
 * Shell inserts the sidebar, topbar (title + basket button) and the basket drawer.
 *
 * data-page keys (highlight the sidebar item):
 *   bank      index.html, question.html, editor.html
 *   import    import.html
 *   review    review.html
 *   papers    papers.html, paper-edit.html, export.html
 *   exports   exports.html
 *   taxonomy  taxonomy.html
 *   settings  settings.html
 *
 * ===== 2. Question data (window.MOCK.QUESTIONS[i]) =====
 *   id          'q01'
 *   type        '选择' | '填空' | '解答' | '判断' | '其他'
 *   difficulty  1..5  (易, 较易, 中, 较难, 难)
 *   grades      ['七上', ...]           chapters  [section or chapter ids from MOCK.CHAPTERS]
 *   tags        ['绝对值', ...]
 *   sourceMark  '【18年附中期中】' | null; sourceFile 'xxx.pdf'; sourcePage 1 | null
 *   createdAt   'YYYY-MM-DD HH:mm'; lastUsedAt 'YYYY-MM-DD' | null; usedCount number; score number (optional)
 *   stem        ['paragraph', ...]       rich text strings (see below)
 *   options     ['A text', 'B text', ...] optional; labels A/B/C/D are added by the renderer
 *   subs        [{ label: '(1)' | '①', lines: ['line', ...] }]  optional sub-questions
 *   figure      { kind: 'numberline' | 'cups' | 'cards', ... }   optional, drawn by Shell.figure
 * Rich text strings: $...$ is inline LaTeX (KaTeX); 3+ underscores (___) is a blank line,
 * longer runs give longer blanks. Everything else is plain text (HTML is escaped).
 * Write strings with String.raw so LaTeX backslashes survive.
 *
 * ===== 3. Rendering questions =====
 *   Shell.questionCard(q, { no, selected, selectable }) -> HTML string of the full P1 card
 *       (.qcard: gutter with number/checkbox/red tick, meta, body, figure, tags/source).
 *   Shell.mountQuestion(el, q, { figure: 'right' | 'below' | false })   one step: renders the
 *       question into el (el gets class .q-view; body in a .q-body child with paper typography,
 *       figure in .q-fig, on the right by default like the list card) and keeps the option
 *       layout correct. Use this for detail, editor preview and paper preview views.
 *   Shell.hydrate(root)          call after inserting HTML that contains .q-opts
 *       (e.g. after innerHTML = cards). It watches every option group with a ResizeObserver,
 *       so the 4/2/1 column layout is recomputed when the box becomes visible, is resized,
 *       and once web fonts finish loading. You do not need your own resize handlers.
 *   Lower level: Shell.renderQuestionBody(q) returns inner HTML only (wrap it in an
 *       element with class "q-body" yourself), Shell.renderInline(str) renders one rich string,
 *       Shell.layoutOptions(root) recomputes columns immediately (needs a visible box).
 *   Shell.figure(spec) -> SVG string. Built-in kinds: numberline {min, max, points:[{x, top, bottom}]},
 *       cups, cards. Add a kind with Shell.registerFigure('kind', function (spec) { return '<svg class="fig">...'; }).
 *       Unknown kinds render a dashed "配图" placeholder instead of nothing.
 *   Shell.chapterPath(id) -> ['七年级上册', '第一章 有理数', '1.2 ...']; Shell.getQuestion(id).
 *
 * ===== 4. Basket (shared across pages via localStorage 'proto.basket') =====
 *   Shell.basket.ids() -> ordered id array      .has(id)
 *   .add(id | ids)  .remove(id | ids)  .toggle(id)  .move(id, toIndex)  .clear()
 *   .onChange(fn(ids))   called after every change
 *   Shell.openDrawer() / Shell.closeDrawer(). "生成组卷" links to paper-edit.html?from=basket;
 *   that page should read Shell.basket.ids() for the question order.
 *
 * ===== 5. Feedback =====
 *   Shell.toast('已加入选题篮')                         short status message, 2.2s
 *   Shell.confirm({ title, body, okText, danger }) -> Promise<boolean>   body is plain text
 *   Shell.modal({ title, body, okText, cancelText, danger, onOk(modalEl) }) -> Promise<boolean>
 *       body is HTML; return false from onOk to keep the dialog open (e.g. validation).
 *   Shell.demoStates(['正常', '加载中', ...], fn(state))   prototype-only state switch in the sidebar
 *   Shell.icon(name), Shell.esc(str), Shell.setTheme('light' | 'dark').
 */
(function () {
  'use strict';

  const LS_THEME = 'proto.theme';
  const LS_BASKET = 'proto.basket';
  const DEFAULT_BASKET = ['q03', 'q10', 'q16', 'q20'];

  // Apply theme as early as possible to avoid a flash.
  const savedTheme = safeGet(LS_THEME);
  document.documentElement.setAttribute('data-theme', savedTheme === 'dark' ? 'dark' : 'light');

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* file:// without storage */ }
  }

  // ---------- Icons (inline SVG, stroke = currentColor) ----------
  const ICON_PATHS = {
    bank: '<path d="M4 5.5h11M4 10h11M4 14.5h7"/><rect x="2" y="2.5" width="15" height="15" rx="2"/>',
    import: '<path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5"/><path d="M3.5 13v2.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V13"/>',
    review: '<path d="M4 10.5 8 14.5 16 5.5"/>',
    papers: '<path d="M6 2.5h6.5L16 6v11.5H6z"/><path d="M12.5 2.5V6H16M8.5 10h5M8.5 13h5"/><path d="M4 5v13.5h9"/>',
    exports: '<path d="M10 2.5a7.5 7.5 0 1 0 7.5 7.5"/><path d="M10 6v4l2.5 2.5"/>',
    taxonomy: '<path d="M3.5 4h5M3.5 4v12M3.5 10h5M3.5 16h5"/><rect x="9.5" y="2" width="7" height="4" rx="1"/><rect x="9.5" y="8" width="7" height="4" rx="1"/><rect x="9.5" y="14" width="7" height="4" rx="1"/>',
    settings: '<circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/>',
    basket: '<path d="M3 7.5h14l-1.4 8.2a1.5 1.5 0 0 1-1.5 1.3H5.9a1.5 1.5 0 0 1-1.5-1.3z"/><path d="M7 7.5 9 3M13 7.5 11 3M8 11v3M12 11v3"/>',
    close: '<path d="M5 5l10 10M15 5 5 15"/>',
    search: '<circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4.5 4.5"/>',
    chevron: '<path d="m7.5 5 5 5-5 5"/>',
    caret: '<path d="m6 8 4 4 4-4"/>',
    grip: '<circle cx="7.5" cy="5" r="1"/><circle cx="12.5" cy="5" r="1"/><circle cx="7.5" cy="10" r="1"/><circle cx="12.5" cy="10" r="1"/><circle cx="7.5" cy="15" r="1"/><circle cx="12.5" cy="15" r="1"/>',
    sun: '<circle cx="10" cy="10" r="3.2"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>',
    moon: '<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z"/>',
    panel: '<rect x="2.5" y="3" width="15" height="14" rx="1.5"/><path d="M7.5 3v14"/>',
    plus: '<path d="M10 4v12M4 10h12"/>',
    minus: '<path d="M4 10h12"/>',
    edit: '<path d="M12.5 4.5 15.5 7.5 7 16H4v-3z"/>',
    trash: '<path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6"/>',
    up: '<path d="m5 12 5-5 5 5"/>',
    down: '<path d="m5 8 5 5 5-5"/>',
  };
  function icon(name, cls) {
    return '<svg class="icon ' + (cls || '') + '" viewBox="0 0 20 20" aria-hidden="true">' + (ICON_PATHS[name] || '') + '</svg>';
  }
  // Red-pen tick used for "in basket" marks. Slightly uneven on purpose (hand-drawn).
  const PEN_TICK = '<svg class="pen-tick" viewBox="0 0 32 26" aria-hidden="true"><path d="M3 14.5c2.6 1.4 5 3.8 7.2 8 3.3-8.4 9.6-15.2 18.8-20.5"/></svg>';

  // ---------- Text & math rendering ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function textPart(s) {
    // ___ (3+ underscores) becomes a blank line; longer runs give longer blanks.
    return esc(s).replace(/_{3,}/g, function (m) {
      const em = Math.max(3.5, m.length * 0.75);
      return '<span class="blank" style="width:' + em + 'em"></span>';
    });
  }
  function mathPart(tex) {
    if (window.katex) {
      try {
        return window.katex.renderToString(tex, { throwOnError: true, output: 'html' });
      } catch (e) {
        return '<span class="tex-error" title="公式无法渲染">' + esc(tex) + '</span>';
      }
    }
    // KaTeX not loaded (offline): show source so the teacher still sees the content.
    return '<code class="tex-raw">' + esc(tex) + '</code>';
  }
  function renderInline(str) {
    const parts = String(str).split('$');
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      out += i % 2 === 0 ? textPart(parts[i]) : mathPart(parts[i]);
    }
    return out;
  }
  // Plain-text version (for search and summaries without layout).
  function plainText(q) {
    const chunks = [].concat(q.stem || [], q.options || []);
    (q.subs || []).forEach(function (s) { chunks.push.apply(chunks, s.lines); });
    return chunks.join(' ');
  }

  const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];
  function renderQuestionBody(q) {
    let html = '';
    (q.stem || []).forEach(function (p) { html += '<p class="q-p">' + renderInline(p) + '</p>'; });
    if (q.options && q.options.length) {
      html += '<div class="q-opts cols-4">';
      q.options.forEach(function (o, i) {
        html += '<div class="q-opt"><span class="q-opt-label">' + OPTION_LABELS[i] + '.</span><span class="q-opt-body">' + renderInline(o) + '</span></div>';
      });
      html += '</div>';
    }
    (q.subs || []).forEach(function (s) {
      html += '<div class="q-sub"><span class="q-sub-label">' + esc(s.label) + '</span><div class="q-sub-body">';
      s.lines.forEach(function (l) { html += '<p class="q-p">' + renderInline(l) + '</p>'; });
      html += '</div></div>';
    });
    return html;
  }

  // Options auto layout: 4 columns if every option fits a quarter, else 2, else 1.
  function layoutOptions(root) {
    (root || document).querySelectorAll('.q-opts').forEach(layoutBox);
  }
  function layoutBox(box) {
    const width = box.clientWidth;
    if (!width) return; // not visible yet; the ResizeObserver will call again
    box.dataset.w = width;
    box.classList.add('is-measuring');
    let max = 0;
    box.querySelectorAll('.q-opt').forEach(function (o) { max = Math.max(max, o.getBoundingClientRect().width); });
    box.classList.remove('is-measuring');
    const gap = 16;
    let cols = 1;
    if (max <= (width - gap * 3) / 4) cols = 4;
    else if (max <= (width - gap) / 2) cols = 2;
    box.classList.remove('cols-4', 'cols-2', 'cols-1');
    box.classList.add('cols-' + cols);
    box.dataset.cols = cols;
  }

  // Re-layout an option group whenever its width changes (became visible, window or panel resized).
  const observed = new Set();
  function unobserve(box) {
    if (optObserver) optObserver.unobserve(box);
    observed.delete(box);
  }
  const optObserver = window.ResizeObserver ? new ResizeObserver(function (entries) {
    entries.forEach(function (e) {
      const box = e.target;
      if (!box.isConnected) { unobserve(box); return; } // removed from the page
      if (String(box.clientWidth) !== box.dataset.w) layoutBox(box);
    });
  }) : null;
  function hydrate(root) {
    // Drop boxes that were removed by a re-render (e.g. list innerHTML replaced).
    observed.forEach(function (box) { if (!box.isConnected) unobserve(box); });
    (root || document).querySelectorAll('.q-opts').forEach(function (box) {
      layoutBox(box);
      if (optObserver && !observed.has(box)) { optObserver.observe(box); observed.add(box); }
    });
  }
  // Option widths change once KaTeX fonts arrive, so lay out everything again then.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { layoutOptions(document); });
  }
  // opts.figure: 'right' (default, same as the list card), 'below', or false to omit the image.
  function mountQuestion(el, q, opts) {
    const place = opts && opts.figure !== undefined ? opts.figure : 'right';
    const fig = q.figure && place ? figure(q.figure) : '';
    el.classList.add('q-view');
    el.classList.remove('has-fig', 'fig-right', 'fig-below');
    if (fig) el.classList.add('has-fig', place === 'below' ? 'fig-below' : 'fig-right');
    el.innerHTML = '<div class="q-body">' + renderQuestionBody(q) + '</div>' +
      (fig ? '<figure class="q-fig">' + fig + '</figure>' : '');
    hydrate(el);
    return el;
  }

  // ---------- Figures (simple SVG stand-ins for question images) ----------
  const FIGURES = {
    numberline: function (spec) { return numberLine(spec); },
    cups: function () { return cupsFigure(); },
    cards: function () { return cardsFigure(); },
  };
  function registerFigure(kind, fn) { FIGURES[kind] = fn; }
  function figure(spec) {
    if (!spec) return '';
    if (FIGURES[spec.kind]) return FIGURES[spec.kind](spec);
    // Unknown kind: visible placeholder rather than silently dropping the image.
    return '<svg class="fig" viewBox="0 0 220 90" role="img" aria-label="配图"><rect class="fig-missing" x="2" y="2" width="216" height="86" rx="4"/>' +
      '<text x="110" y="50" class="fig-label">配图（' + esc(spec.kind || '未知') + '）</text></svg>';
  }
  function numberLine(spec) {
    const W = 220, H = 64, pad = 14, y = 30;
    const sx = function (x) { return pad + (x - spec.min) / (spec.max - spec.min) * (W - pad * 2 - 10); };
    let s = '<svg class="fig" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="数轴示意图">';
    s += '<line x1="' + (pad - 6) + '" y1="' + y + '" x2="' + (W - 6) + '" y2="' + y + '"/>';
    s += '<path class="fill" d="M' + (W - 4) + ' ' + y + 'l-9 -4v8z"/>';
    spec.points.forEach(function (p) {
      const x = sx(p.x).toFixed(1);
      if (p.x === 0) s += '<line x1="' + x + '" y1="' + (y - 5) + '" x2="' + x + '" y2="' + y + '"/>';
      else s += '<circle class="fill" cx="' + x + '" cy="' + y + '" r="2.6"/>';
      if (p.top) s += '<text x="' + x + '" y="' + (y - 10) + '" class="fig-var">' + esc(p.top) + '</text>';
      if (p.bottom) s += '<text x="' + x + '" y="' + (y + 20) + '" class="' + (p.bottom === '0' ? 'fig-num' : 'fig-var') + '">' + esc(p.bottom) + '</text>';
    });
    return s + '</svg>';
  }
  function cupsFigure() {
    // 1, 2, 3 stacked cups with height marks 10cm / 13cm / 16cm
    // Each stack: cups (26 wide) + height bar at x+31 + label above the bar, 80 apart so labels never overlap.
    let s = '<svg class="fig" viewBox="0 0 232 100" role="img" aria-label="杯子叠放示意图">';
    const cup = function (x, y) { return '<path d="M' + x + ' ' + y + 'h26l-4 26h-18z"/>'; };
    const stack = function (x, n, label) {
      const base = 96, top = base - 26 - (n - 1) * 8;
      let g = '';
      for (let i = 0; i < n; i++) g += cup(x, top + i * 8);
      g += '<line x1="' + (x + 31) + '" y1="' + top + '" x2="' + (x + 31) + '" y2="' + base + '"/>';
      g += '<line x1="' + (x + 28) + '" y1="' + top + '" x2="' + (x + 34) + '" y2="' + top + '"/>';
      g += '<line x1="' + (x + 28) + '" y1="' + base + '" x2="' + (x + 34) + '" y2="' + base + '"/>';
      g += '<text x="' + (x + 20) + '" y="' + (top - 6) + '" class="fig-label">' + label + '</text>';
      return g;
    };
    s += stack(4, 1, '10cm') + stack(84, 2, '13cm') + stack(164, 3, '16cm');
    return s + '</svg>';
  }
  function cardsFigure() {
    let s = '<svg class="fig" viewBox="0 0 236 100" role="img" aria-label="长方形卡片摆放示意图">';
    // big rect, small rect, arrangement 1, arrangement 2
    s += '<rect x="4" y="30" width="24" height="62"/><rect x="36" y="78" width="22" height="14"/>';
    s += '<rect x="76" y="30" width="30" height="62"/><rect class="shade" x="84" y="4" width="14" height="22"/>';
    s += '<rect class="shade" x="92" y="64" width="22" height="14"/><rect class="shade" x="92" y="78" width="22" height="14"/>';
    s += '<text x="118" y="50" class="fig-var" text-anchor="start">a</text>';
    s += '<rect x="150" y="30" width="30" height="62"/><rect class="shade" x="150" y="16" width="22" height="14"/>';
    s += '<rect class="shade" x="166" y="48" width="14" height="22"/><rect class="shade" x="166" y="70" width="14" height="22"/>';
    s += '<text x="186" y="44" class="fig-var" text-anchor="start">b</text>';
    s += '<text x="92" y="99" class="fig-small">方式一</text><text x="166" y="99" class="fig-small">方式二</text>';
    return s + '</svg>';
  }

  // ---------- Data lookup ----------
  const MOCK = window.MOCK || { QUESTIONS: [] };
  function getQuestion(id) {
    return MOCK.QUESTIONS.find(function (q) { return q.id === id; });
  }
  const chapterIndex = {};
  (function index(node, parent, depth) {
    if (!node) return;
    chapterIndex[node.id] = { node: node, parent: parent, depth: depth };
    (node.children || []).forEach(function (c) { index(c, node.id, depth + 1); });
  })(MOCK.CHAPTERS, null, 0);
  // Names from volume down to the node, e.g. ['七年级上册', '第一章 有理数', '1.2 ...'].
  function chapterPath(id) {
    const p = [];
    let cur = id;
    while (cur && chapterIndex[cur] && chapterIndex[cur].depth > 0) {
      p.unshift(chapterIndex[cur].node.name);
      cur = chapterIndex[cur].parent;
    }
    return p;
  }
  function diffHTML(level) {
    const names = MOCK.DIFFICULTIES || [];
    let ticks = '';
    for (let i = 1; i <= 5; i++) ticks += '<i class="' + (i <= level ? 'on' : '') + '"></i>';
    return '<span class="diff" title="难度：' + names[level - 1] + '"><span class="diff-ticks">' + ticks + '</span>' + names[level - 1] + '</span>';
  }
  // Full P1 question card. opts: { no: display number, selected: bool, selectable: bool (default true) }
  // Call Shell.hydrate(container) after inserting the HTML.
  function questionCard(q, opts) {
    opts = opts || {};
    const no = opts.no || '';
    const selectable = opts.selectable !== false;
    const inBasket = basket.has(q.id);
    const p = chapterPath(q.chapters[0]);
    const more = q.chapters.length > 1
      ? ' <span class="meta-chip" title="' + esc(q.chapters.slice(1).map(function (c) { return chapterPath(c).slice(1).join(' › '); }).join('；')) + '">另 ' + (q.chapters.length - 1) + ' 节</span>' : '';
    const grades = q.grades.map(function (g) { return '<span class="meta-chip">' + esc(g) + '</span>'; }).join('');
    const src = q.sourceMark ? '<span class="qc-source">' + esc(q.sourceMark) + '</span>' : '';
    const fig = q.figure ? '<figure class="qc-fig">' + figure(q.figure) + '</figure>' : '';
    const page = q.sourcePage ? ' 第 ' + q.sourcePage + ' 页' : '';
    const used = q.usedCount ? '<span class="used">用过 ' + q.usedCount + ' 次</span>' : '';
    return '<article class="qcard' + (q.figure ? ' has-fig' : '') + (inBasket ? ' in-basket' : '') + (opts.selected ? ' is-selected' : '') + '" data-id="' + q.id + '">' +
      '<div class="qc-gutter">' +
        (selectable ? '<input type="checkbox" class="check" data-select aria-label="选择第 ' + no + ' 题"' + (opts.selected ? ' checked' : '') + '>' : '') +
        '<span class="qc-no">' + no + '</span>' + PEN_TICK +
      '</div>' +
      '<div class="qc-head">' +
        '<span class="type-tag">' + q.type + '</span>' + diffHTML(q.difficulty) + grades +
        '<span class="qc-path" title="' + esc(p.join(' › ')) + '">' + esc(p.slice(1).join(' › ')) + '</span>' + more + src +
        '<div class="qc-actions">' + basketButtonHTML(inBasket) +
          '<a class="btn btn-ghost" href="editor.html?id=' + q.id + '">' + icon('edit') + '编辑</a>' +
          '<a class="btn btn-ghost" href="question.html?id=' + q.id + '">详情</a>' +
        '</div>' +
      '</div>' +
      '<div class="qc-body q-body">' + renderQuestionBody(q) + '</div>' + fig +
      '<div class="qc-foot">' +
        q.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') +
        '<span class="src">' + esc(q.sourceFile) + page + '</span>' + used +
      '</div>' +
    '</article>';
  }
  // The card's basket toggle: <button data-basket>. Pages handle its click (Shell.basket.toggle).
  function basketButtonHTML(on) {
    return '<button type="button" class="btn btn-pen' + (on ? ' is-on' : '') + '" data-basket>' +
      (on ? icon('minus') + '移出选题篮' : icon('plus') + '加入选题篮') + '</button>';
  }
  // Keep every .qcard on the page in sync with the basket (red tick + button text).
  function syncCards() {
    document.querySelectorAll('.qcard').forEach(function (card) {
      const on = basket.has(card.dataset.id);
      card.classList.toggle('in-basket', on);
      const b = card.querySelector('[data-basket]');
      if (b) {
        b.classList.toggle('is-on', on);
        b.innerHTML = on ? icon('minus') + '移出选题篮' : icon('plus') + '加入选题篮';
      }
    });
  }
  function summaryLine(q) {
    // Stem plus the first sub-question, so short stems like "计算：" stay recognizable.
    const parts = (q.stem || []).slice();
    if (q.subs && q.subs.length) parts.push(q.subs[0].label + q.subs[0].lines[0]);
    return parts.join(' ');
  }

  // ---------- Basket ----------
  const listeners = [];
  let basketIds = (function () {
    const raw = safeGet(LS_BASKET);
    if (raw === null) return DEFAULT_BASKET.slice();
    try { return JSON.parse(raw).filter(function (id) { return getQuestion(id); }); } catch (e) { return []; }
  })();
  function saveBasket() {
    safeSet(LS_BASKET, JSON.stringify(basketIds));
    listeners.forEach(function (fn) { fn(basketIds.slice()); });
  }
  const basket = {
    ids: function () { return basketIds.slice(); },
    has: function (id) { return basketIds.indexOf(id) >= 0; },
    add: function (ids) {
      [].concat(ids).forEach(function (id) { if (!basket.has(id)) basketIds.push(id); });
      saveBasket();
    },
    remove: function (ids) {
      const drop = [].concat(ids);
      basketIds = basketIds.filter(function (id) { return drop.indexOf(id) < 0; });
      saveBasket();
    },
    toggle: function (id) { basket.has(id) ? basket.remove(id) : basket.add(id); },
    move: function (id, toIndex) {
      const from = basketIds.indexOf(id);
      if (from < 0) return;
      basketIds.splice(from, 1);
      basketIds.splice(Math.max(0, Math.min(toIndex, basketIds.length)), 0, id);
      saveBasket();
    },
    clear: function () { basketIds = []; saveBasket(); },
    onChange: function (fn) { listeners.push(fn); },
  };

  // ---------- Theme ----------
  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    safeSet(LS_THEME, t);
    document.querySelectorAll('[data-theme-choice]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.themeChoice === t));
    });
  }

  // ---------- Navigation ----------
  const NAV = [
    { key: 'bank', label: '题库', href: 'index.html', icon: 'bank' },
    { key: 'import', label: '导入', href: 'import.html', icon: 'import', badge: 2, badgeTitle: '2 个导入任务进行中', badgeKind: 'live' },
    // Matches the pending items in review.html (14 items, 1 already approved); review.html updates it live.
    { key: 'review', label: '待审核', href: 'review.html', icon: 'review', badge: 13, badgeTitle: '13 道题待审核' },
    { key: 'papers', label: '组卷', href: 'papers.html', icon: 'papers' },
    { key: 'exports', label: '导出记录', href: 'exports.html', icon: 'exports' },
    { key: 'taxonomy', label: '分类管理', href: 'taxonomy.html', icon: 'taxonomy' },
    { key: 'settings', label: '设置', href: 'settings.html', icon: 'settings' },
  ];

  function buildSidebar(page) {
    const aside = document.createElement('aside');
    aside.className = 'sidebar';
    let nav = '';
    NAV.forEach(function (n) {
      const current = n.key === page ? ' aria-current="page"' : '';
      const badge = n.badge ? '<span class="nav-badge' + (n.badgeKind === 'live' ? ' is-live' : '') + '" title="' + n.badgeTitle + '">' + n.badge + '</span>' : '';
      nav += '<a class="nav-item" href="' + n.href + '"' + current + '>' + icon(n.icon) + '<span class="nav-label">' + n.label + '</span>' + badge + '</a>';
    });
    aside.innerHTML =
      '<div class="brand">' + PEN_TICK + '<span class="brand-name">数学题库</span></div>' +
      '<nav class="nav" aria-label="主导航">' + nav + '</nav>' +
      '<div class="sidebar-foot">' +
        '<div class="demo-slot" hidden></div>' +
        '<div class="theme-switch" role="group" aria-label="主题">' +
          '<button type="button" data-theme-choice="light">' + icon('sun') + '浅色</button>' +
          '<button type="button" data-theme-choice="dark">' + icon('moon') + '深色</button>' +
        '</div>' +
      '</div>';
    aside.querySelectorAll('[data-theme-choice]').forEach(function (b) {
      b.addEventListener('click', function () { setTheme(b.dataset.themeChoice); });
    });
    return aside;
  }

  function buildTopbar(title) {
    const bar = document.createElement('header');
    bar.className = 'topbar';
    bar.innerHTML =
      '<h1 class="page-title">' + esc(title) + '</h1>' +
      '<div class="topbar-slot"></div>' +
      '<button type="button" class="basket-btn" aria-haspopup="dialog" aria-controls="basket-drawer">' +
        icon('basket') + '<span>选题篮</span><span class="basket-count" aria-live="polite">0</span>' +
      '</button>';
    bar.querySelector('.basket-btn').addEventListener('click', openDrawer);
    return bar;
  }

  // ---------- Basket drawer ----------
  let drawer, scrim, lastFocus;
  function buildDrawer() {
    scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.hidden = true;
    scrim.addEventListener('click', closeDrawer);

    drawer = document.createElement('aside');
    drawer.className = 'drawer';
    drawer.id = 'basket-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-labelledby', 'drawer-title');
    drawer.hidden = true;
    drawer.innerHTML =
      '<header class="drawer-head">' +
        '<h2 id="drawer-title">选题篮 <span class="drawer-count"></span></h2>' +
        '<button type="button" class="icon-btn" data-close aria-label="关闭选题篮">' + icon('close') + '</button>' +
      '</header>' +
      '<div class="drawer-stats"></div>' +
      '<p class="drawer-hint">拖动左侧把手调整顺序，生成组卷时按此顺序编号。</p>' +
      '<ol class="basket-list"></ol>' +
      '<div class="drawer-empty" hidden>' +
        '<p class="empty-title">选题篮是空的</p>' +
        '<p class="empty-text">在题库里点“加入选题篮”，题目会按加入顺序出现在这里。</p>' +
      '</div>' +
      '<footer class="drawer-foot">' +
        '<button type="button" class="btn btn-ghost" data-clear>清空</button>' +
        '<a class="btn btn-primary" data-make href="paper-edit.html?from=basket">生成组卷</a>' +
      '</footer>';
    drawer.querySelector('[data-close]').addEventListener('click', closeDrawer);
    drawer.querySelector('[data-clear]').addEventListener('click', function () {
      const n = basketIds.length;
      if (!n) return;
      confirmDialog({
        title: '清空选题篮？',
        body: '将移出全部 ' + n + ' 道题。题目仍保留在题库中。',
        okText: '清空', danger: true,
      }).then(function (ok) { if (ok) { basket.clear(); toast('已清空选题篮'); } });
    });
    // Document-level so Escape still works after list re-render moves focus out of the drawer.
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !drawer.hidden && drawer.classList.contains('is-open') && !document.querySelector('.modal-back')) closeDrawer();
    });
    document.body.appendChild(scrim);
    document.body.appendChild(drawer);
    bindDrag(drawer.querySelector('.basket-list'));
  }

  function renderDrawer() {
    if (!drawer) return;
    const ids = basketIds;
    drawer.querySelector('.drawer-count').textContent = ids.length ? '（' + ids.length + ' 道）' : '';
    const counts = {};
    ids.forEach(function (id) {
      const q = getQuestion(id);
      counts[q.type] = (counts[q.type] || 0) + 1;
    });
    const types = (MOCK.TYPES || []).filter(function (t) { return counts[t]; });
    drawer.querySelector('.drawer-stats').innerHTML = types.map(function (t) {
      return '<div class="stat"><span class="stat-num">' + counts[t] + '</span><span class="stat-label">' + t + '题</span></div>';
    }).join('');
    const list = drawer.querySelector('.basket-list');
    list.innerHTML = ids.map(function (id, i) {
      const q = getQuestion(id);
      return '<li class="basket-item" draggable="true" data-id="' + id + '">' +
        '<span class="grip" title="拖动排序">' + icon('grip') + '</span>' +
        '<span class="basket-idx">' + (i + 1) + '</span>' +
        '<span class="type-tag">' + q.type + '</span>' +
        '<span class="basket-summary paper-text">' + renderInline(summaryLine(q)) + '</span>' +
        '<span class="basket-move">' +
          '<button type="button" class="icon-btn sm" data-up aria-label="上移"' + (i === 0 ? ' disabled' : '') + '>' + icon('up') + '</button>' +
          '<button type="button" class="icon-btn sm" data-down aria-label="下移"' + (i === ids.length - 1 ? ' disabled' : '') + '>' + icon('down') + '</button>' +
        '</span>' +
        '<button type="button" class="icon-btn sm" data-remove aria-label="移出选题篮">' + icon('close') + '</button>' +
      '</li>';
    }).join('');
    list.querySelectorAll('.basket-item').forEach(function (li, i) {
      const id = li.dataset.id;
      li.querySelector('[data-remove]').addEventListener('click', function () { basket.remove(id); });
      li.querySelector('[data-up]').addEventListener('click', function () { basket.move(id, i - 1); });
      li.querySelector('[data-down]').addEventListener('click', function () { basket.move(id, i + 1); });
    });
    const empty = ids.length === 0;
    drawer.querySelector('.drawer-empty').hidden = !empty;
    drawer.querySelector('.drawer-hint').hidden = empty;
    drawer.querySelector('.drawer-stats').hidden = empty;
    drawer.querySelector('[data-clear]').disabled = empty;
    const make = drawer.querySelector('[data-make]');
    make.classList.toggle('is-disabled', empty);
    make.setAttribute('aria-disabled', String(empty));
    make.tabIndex = empty ? -1 : 0;
  }

  function bindDrag(list) {
    let dragId = null;
    list.addEventListener('dragstart', function (e) {
      const li = e.target.closest('.basket-item');
      if (!li) return;
      dragId = li.dataset.id;
      li.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
    });
    list.addEventListener('dragover', function (e) {
      if (!dragId) return;
      e.preventDefault();
      const li = e.target.closest('.basket-item');
      list.querySelectorAll('.drop-before,.drop-after').forEach(function (n) { n.classList.remove('drop-before', 'drop-after'); });
      if (!li || li.dataset.id === dragId) return;
      const r = li.getBoundingClientRect();
      li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    });
    list.addEventListener('drop', function (e) {
      e.preventDefault();
      const li = e.target.closest('.basket-item');
      if (!dragId || !li || li.dataset.id === dragId) return;
      const ids = basketIds.filter(function (id) { return id !== dragId; });
      let to = ids.indexOf(li.dataset.id);
      if (li.classList.contains('drop-after')) to += 1;
      basket.move(dragId, to);
    });
    list.addEventListener('dragend', function () {
      dragId = null;
      list.querySelectorAll('.is-dragging,.drop-before,.drop-after').forEach(function (n) {
        n.classList.remove('is-dragging', 'drop-before', 'drop-after');
      });
    });
  }

  let closeTimer = null;
  function openDrawer() {
    clearTimeout(closeTimer); // reopening during the close animation must not be hidden afterwards
    lastFocus = document.activeElement;
    renderDrawer();
    scrim.hidden = false;
    drawer.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-open');
      drawer.classList.add('is-open');
      drawer.querySelector('[data-close]').focus();
    });
  }
  function closeDrawer() {
    scrim.classList.remove('is-open');
    drawer.classList.remove('is-open');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(function () { drawer.hidden = true; scrim.hidden = true; }, 200);
    if (lastFocus) lastFocus.focus();
  }

  let countShown = null;
  function updateBasketCount() {
    const el = document.querySelector('.basket-count');
    if (el) {
      el.textContent = basketIds.length;
      el.classList.toggle('is-zero', basketIds.length === 0);
      if (countShown !== null && countShown !== basketIds.length) {
        el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
      }
      countShown = basketIds.length;
    }
    if (drawer && !drawer.hidden) renderDrawer();
  }

  // ---------- Toast & modal ----------
  let toastTimer;
  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
  }

  // Generic modal. opts: { title, body (html), okText, cancelText, danger, onOk(modalEl) -> false to keep open }
  function modal(opts) {
    return new Promise(function (resolve) {
      const back = document.createElement('div');
      back.className = 'modal-back';
      back.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
          '<h2 id="modal-title" class="modal-title">' + esc(opts.title) + '</h2>' +
          '<div class="modal-body">' + (opts.body || '') + '</div>' +
          '<div class="modal-foot">' +
            '<button type="button" class="btn btn-ghost" data-cancel>' + esc(opts.cancelText || '取消') + '</button>' +
            '<button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok>' + esc(opts.okText || '确定') + '</button>' +
          '</div>' +
        '</div>';
      const prev = document.activeElement;
      function close(result) {
        back.remove();
        if (prev) prev.focus();
        resolve(result);
      }
      back.addEventListener('click', function (e) { if (e.target === back) close(false); });
      back.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(false); });
      back.querySelector('[data-cancel]').addEventListener('click', function () { close(false); });
      back.querySelector('[data-ok]').addEventListener('click', function () {
        if (opts.onOk && opts.onOk(back.querySelector('.modal')) === false) return;
        close(true);
      });
      document.body.appendChild(back);
      back.querySelector('[data-ok]').focus();
    });
  }
  function confirmDialog(opts) {
    return modal({ title: opts.title, body: '<p>' + esc(opts.body) + '</p>', okText: opts.okText, danger: opts.danger });
  }

  // ---------- Prototype demo states (clearly marked, prototype only) ----------
  function demoStates(states, onChange) {
    const slot = document.querySelector('.demo-slot');
    if (!slot) return;
    slot.hidden = false;
    slot.innerHTML = '<label class="demo-label" for="demo-state">原型演示</label>' +
      '<select id="demo-state" class="select sm">' + states.map(function (s) {
        return '<option>' + esc(s) + '</option>';
      }).join('') + '</select>';
    slot.querySelector('select').addEventListener('change', function (e) { onChange(e.target.value); });
  }

  // ---------- Boot ----------
  const readyFns = [];
  let booted = false;
  function ready(fn) { booted ? fn() : readyFns.push(fn); }

  document.addEventListener('DOMContentLoaded', function () {
    const body = document.body;
    const app = document.querySelector('.app');
    const ws = document.querySelector('.workspace');
    if (app && ws) {
      app.insertBefore(buildSidebar(body.dataset.page), app.firstChild);
      const bar = buildTopbar(body.dataset.title || '');
      ws.insertBefore(bar, ws.firstChild);
      const center = ws.querySelector('.topbar-center');
      if (center) bar.querySelector('.topbar-slot').appendChild(center);
    }
    setTheme(document.documentElement.getAttribute('data-theme'));
    buildDrawer();
    basket.onChange(updateBasketCount);
    basket.onChange(syncCards);
    updateBasketCount();
    booted = true;
    readyFns.forEach(function (fn) { fn(); });
    if (!window.katex) toast('公式库未加载（需联网），公式暂以源码显示');
  });

  window.Shell = {
    ready: ready, icon: icon, PEN_TICK: PEN_TICK, esc: esc,
    renderInline: renderInline, renderQuestionBody: renderQuestionBody, plainText: plainText,
    layoutOptions: layoutOptions, hydrate: hydrate, mountQuestion: mountQuestion,
    questionCard: questionCard, chapterPath: chapterPath,
    figure: figure, registerFigure: registerFigure, getQuestion: getQuestion,
    basket: basket, openDrawer: openDrawer, closeDrawer: closeDrawer,
    toast: toast, modal: modal, confirm: confirmDialog, demoStates: demoStates, setTheme: setTheme,
  };
})();
