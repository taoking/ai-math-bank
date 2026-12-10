Shell.ready(function () {
  'use strict';
  const { esc, icon, toast } = Shell;
  const $ = selector => document.querySelector(selector);
  const catalog = Flow.load('taxonomy', {
    books: [MOCK.CHAPTERS],
    tags: MOCK.TAGS,
    links: MOCK.QUESTIONS.map(({ id, chapters, tags }) => ({ id, chapters, tags })),
    suggestions: [
      { name: '数轴与绝对值', source: '有理数专题', ids: ['q11', 'q12', 'q13'] },
      { name: '代数式实际应用', source: '代数式单元练习', ids: ['q14', 'q17', 'q19'] },
    ],
  });
  const levels = ['教材', '册', '章', '节'];
  const tree = $('#chapter-tree');
  const detail = $('#chapter-detail');
  const tagsList = $('#tags-list');
  const suggestions = $('#tag-suggestions');
  const open = new Set(['pep', '7a', '7a-1', '7a-2', '7a-3']);
  let selected = catalog.books[0]?.children?.[0]?.children?.[0]?.id ?? catalog.books[0]?.id;
  let nodes;

  function save() { Flow.save('taxonomy', catalog); }

  $('#taxonomy-tabs').addEventListener('click', event => {
    const tab = event.target.closest('[data-tab]');
    if (!tab) return;
    for (const button of $('#taxonomy-tabs').querySelectorAll('button')) {
      const active = button === tab;
      button.setAttribute('aria-pressed', String(active));
      document.getElementById(button.getAttribute('aria-controls')).hidden = !active;
    }
  });

  function index(list, path = []) {
    for (const node of list) {
      const nodePath = [...path, node];
      nodes.set(node.id, { node, list, path: nodePath });
      index(node.children || [], nodePath);
    }
  }

  function chapterIds(node) {
    return [node.id, ...(node.children || []).flatMap(chapterIds)];
  }

  function chapterCount(node) {
    const ids = new Set(chapterIds(node));
    return catalog.links.filter(link => link.chapters.some(id => ids.has(id))).length;
  }

  function treeItems(list, parentId = 'books') {
    return list.map(node => {
      const children = node.children || [];
      const expanded = open.has(node.id);
      const active = node.id === selected;
      const count = chapterCount(node);
      return `<li>
        <div class="taxonomy-row flow-drag${active ? ' is-current' : ''}" data-reorder="${node.id}" data-siblings="${parentId}">
          <span class="grip" ${list.length > 1 ? 'title="拖动调整同级顺序" draggable="true"' : ''}>${list.length > 1 ? icon('grip') : ''}</span>
          ${children.length ? `<button type="button" class="icon-btn sm tw" data-open aria-label="${expanded ? '收起' : '展开'}${esc(node.name)}" aria-expanded="${expanded}">${icon('chevron')}</button>` : '<span class="tw" aria-hidden="true"></span>'}
          <button type="button" class="tree-node${count ? '' : ' is-empty'}" data-select ${active ? 'aria-current="true"' : ''}>
            <span class="label" title="${esc(node.name)}">${esc(node.name)}</span><span class="count">${count} 道</span>
          </button>
        </div>
        ${children.length && expanded ? `<ul>${treeItems(children, node.id)}</ul>` : ''}
      </li>`;
    }).join('');
  }

  function renderChapters() {
    nodes = new Map();
    index(catalog.books);
    tree.innerHTML = treeItems(catalog.books) || '<li class="state"><p class="empty-title">还没有教材</p><p class="empty-text">新增教材，或导入一份目录。</p></li>';
    const current = nodes.get(selected);
    if (!current) {
      detail.innerHTML = '<p class="flow-muted">选择一项章节查看设置。</p>';
      return;
    }
    const { node, list, path } = current;
    const nextLevel = levels[path.length];
    detail.innerHTML = `<div>
      <p class="flow-muted flow-wrap">${path.map(entry => esc(entry.name)).join(' › ')}</p>
      <h3 class="taxonomy-content-title">${esc(node.name)}</h3>
    </div>
    <p class="taxonomy-associated"><strong>${chapterCount(node)}</strong><span class="flow-muted">道关联题目</span></p>
    <div class="flow-actions">
      ${nextLevel ? `<button type="button" class="btn btn-primary" data-chapter="add">新增${nextLevel}</button>` : ''}
      <button type="button" class="btn" data-chapter="rename">重命名</button>
      <button type="button" class="btn btn-ghost btn-danger-text" data-chapter="delete">删除</button>
    </div>
    <div class="flow-actions">
      <button type="button" class="btn" data-chapter="up" ${list.indexOf(node) === 0 ? 'disabled' : ''}>${icon('up')}上移</button>
      <button type="button" class="btn" data-chapter="down" ${list.indexOf(node) === list.length - 1 ? 'disabled' : ''}>${icon('down')}下移</button>
      <span class="flow-muted">也可拖动同级目录排序</span>
    </div>`;
  }

  tree.addEventListener('click', event => {
    const button = event.target.closest('[data-select], [data-open]');
    if (!button) return;
    const id = button.closest('[data-reorder]').dataset.reorder;
    const toggle = button.hasAttribute('data-open');
    if (toggle) {
      if (open.has(id)) {
        open.delete(id);
        if (nodes.get(selected)?.path.some(parent => parent.id === id)) selected = id;
      } else open.add(id);
    } else selected = id;
    renderChapters();
    tree.querySelector(`[data-reorder="${id}"] [data-${toggle ? 'open' : 'select'}]`).focus();
  });

  function move(from, to, after) {
    const { node, list } = nodes.get(from);
    list.splice(list.indexOf(node), 1);
    const index = list.indexOf(nodes.get(to).node);
    list.splice(index + (after ? 1 : 0), 0, node);
    save();
    renderChapters();
  }
  Flow.bindReorder(tree, move);

  function addChapter(parent) {
    const siblings = parent ? (parent.node.children ??= []) : catalog.books;
    const level = levels[parent?.path.length ?? 0];
    Flow.nameDialog('新增' + level, level + '名称', '', value => {
      if (siblings.some(node => node.name === value)) {
        toast('同级目录已存在同名条目');
        return false;
      }
      const node = { id: Flow.id(), name: value, children: [] };
      siblings.push(node);
      if (parent) open.add(parent.node.id);
      selected = node.id;
      save();
      renderChapters();
    });
  }
  $('#add-book').addEventListener('click', () => addChapter());

  detail.addEventListener('click', async event => {
    const button = event.target.closest('[data-chapter]');
    if (!button) return;
    const current = nodes.get(selected);
    const { node, list, path } = current;
    const action = button.dataset.chapter;
    if (action === 'add') {
      addChapter(current);
    } else if (action === 'rename') {
      Flow.nameDialog('重命名' + levels[path.length - 1], '名称', node.name, value => {
        if (list.some(entry => entry !== node && entry.name === value)) {
          toast('同级目录已存在同名条目');
          return false;
        }
        node.name = value;
        save();
        renderChapters();
      });
    } else if (action === 'delete') {
      const ids = new Set(chapterIds(node));
      const ok = await Shell.confirm({
        title: '删除章节目录？',
        body: `将删除“${node.name}”及下级目录，并解除 ${chapterCount(node)} 道题的对应章节关联。题目仍保留。`,
        okText: '删除', danger: true,
      });
      if (!ok) return;
      list.splice(list.indexOf(node), 1);
      catalog.links.forEach(link => { link.chapters = link.chapters.filter(id => !ids.has(id)); });
      selected = path.at(-2)?.id ?? catalog.books[0]?.id;
      save();
      renderChapters();
    } else {
      const after = action === 'down';
      const target = list[list.indexOf(node) + (after ? 1 : -1)];
      if (target) {
        move(node.id, target.id, after);
        const control = detail.querySelector(`[data-chapter="${action}"]`);
        (control.disabled ? detail.querySelector('[data-chapter="rename"]') : control).focus();
      }
    }
  });

  const sampleText = ['例：校本练习目录', '  七年级上册', '    第一章 有理数', '      1.1 数轴'].join('\n');
  function parseCatalog(source) {
    const books = [];
    const path = [];
    for (const line of source.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const padding = line.match(/^\s*/)[0].replaceAll('\t', '  ');
      const depth = padding.length / 2;
      if (!Number.isInteger(depth) || depth >= levels.length || depth > path.length) return [];
      const node = { id: Flow.id(), name: line.trim(), children: [] };
      const siblings = depth === 0 ? books : path[depth - 1].children;
      if (siblings.some(sibling => sibling.name === node.name)) return [];
      siblings.push(node);
      path.splice(depth, path.length - depth, node);
    }
    return books;
  }

  $('#import-catalog').addEventListener('click', () => {
    Shell.modal({
      title: '导入目录',
      body: `<div class="flow-stack">
        <div class="flow-field"><label for="catalog-source">来源</label><select id="catalog-source" class="select"><option value="text">缩进文本</option><option value="excel">Excel（示例）</option></select></div>
        <label class="flow-field" data-text>每级缩进两个空格或一个 Tab<textarea class="input" rows="6" placeholder="${esc(sampleText)}"></textarea></label>
        <div data-excel hidden>
          <p class="flow-muted">示例文件：校本练习目录.xlsx</p>
          <table class="flow-table"><thead><tr><th>教材</th><th>册</th><th>章</th><th>节</th></tr></thead>
            <tbody><tr><td>校本练习目录</td><td>七年级上册</td><td>第一章 有理数</td><td>1.1 数轴</td></tr></tbody></table>
        </div>
      </div>`,
      okText: '导入',
      onOk: modal => {
        const excel = modal.querySelector('select').value === 'excel';
        const source = modal.querySelector('textarea');
        const books = parseCatalog(excel ? sampleText.replace('例：', '') : source.value);
        if (!books.length) {
          toast('请检查目录是否从教材开始，逐级缩进且同级无重名');
          source.focus();
          return false;
        }
        const names = new Set(catalog.books.map(book => book.name));
        if (books.some(book => names.has(book.name))) {
          toast('已存在同名教材，请调整教材名称');
          return false;
        }
        catalog.books.push(...books);
        selected = books[0].id;
        open.add(selected);
        save();
        renderChapters();
        toast(`已导入 ${books.length} 套教材目录`);
      },
    });
    const modal = document.querySelector('.modal-back .modal');
    const source = modal.querySelector('select');
    source.addEventListener('change', () => {
      modal.querySelector('[data-text]').hidden = source.value === 'excel';
      modal.querySelector('[data-excel]').hidden = source.value !== 'excel';
    });
  });

  function tagCount(name) { return catalog.links.filter(link => link.tags.includes(name)).length; }

  function renderTags() {
    tagsList.innerHTML = catalog.tags.map((tag, i) => `<tr data-tag="${i}">
      <td class="flow-wrap"><strong>${esc(tag)}</strong></td>
      <td class="flow-data">${tagCount(tag)} 道</td>
      <td><div class="flow-actions">
        <button type="button" class="btn" data-tag-action="rename">重命名</button>
        <button type="button" class="btn" data-tag-action="merge" ${catalog.tags.length < 2 ? 'disabled' : ''}>合并</button>
        <button type="button" class="btn btn-ghost btn-danger-text" data-tag-action="delete">删除</button>
      </div></td>
    </tr>`).join('') || '<tr><td colspan="3" class="flow-muted">暂无标签，可以新建标签。</td></tr>';
    suggestions.innerHTML = catalog.suggestions.map((suggestion, index) => `<li class="suggestion" data-suggestion="${index}">
      <div class="flow-line"><strong>${esc(suggestion.name)}</strong><span class="type-tag">建议</span></div>
      <p class="flow-muted">${esc(suggestion.source)} · ${suggestion.ids.length} 道题</p>
      <div class="flow-actions">
        <button type="button" class="btn" data-suggest="accept">确认并添加</button>
        <button type="button" class="btn btn-ghost" data-suggest="dismiss">忽略</button>
      </div>
    </li>`).join('') || '<li class="flow-pad flow-muted">暂无待确认的建议。</li>';
  }

  function updateTags() { save(); renderTags(); }
  function replaceTag(oldName, newName) {
    catalog.links.forEach(link => {
      if (!link.tags.includes(oldName)) return;
      const tags = link.tags.filter(tag => tag !== oldName);
      if (newName && !tags.includes(newName)) tags.push(newName);
      link.tags = tags;
    });
  }

  $('#add-tag').addEventListener('click', () => {
    Flow.nameDialog('新建标签', '标签名称', '', name => {
      if (catalog.tags.includes(name)) { toast('已存在同名标签'); return false; }
      catalog.tags.push(name);
      updateTags();
    });
  });
  tagsList.addEventListener('click', async event => {
    const button = event.target.closest('[data-tag-action]');
    if (!button) return;
    const index = Number(button.closest('tr').dataset.tag);
    const name = catalog.tags[index];
    const action = button.dataset.tagAction;
    if (action === 'rename') {
      Flow.nameDialog('重命名标签', '标签名称', name, value => {
        if (value === name) return;
        if (catalog.tags.includes(value)) { toast('已存在同名标签，可使用合并'); return false; }
        replaceTag(name, value);
        catalog.tags[index] = value;
        updateTags();
      });
    } else if (action === 'merge') {
      Shell.modal({
        title: '合并标签',
        body: `<div class="flow-stack">
          <p>“${esc(name)}”关联 ${tagCount(name)} 道题。合并后题目会使用目标标签。</p>
          <div class="flow-field"><label for="merge-target">目标标签</label><select id="merge-target" class="select">${Flow.options(catalog.tags.filter(tag => tag !== name))}</select></div>
        </div>`,
        okText: '合并',
        onOk: modal => {
          replaceTag(name, modal.querySelector('select').value);
          catalog.tags.splice(index, 1);
          updateTags();
        },
      });
    } else {
      const ok = await Shell.confirm({
        title: '删除标签？', body: `“${name}”关联 ${tagCount(name)} 道题。删除后将解除标签关联，题目仍保留。`,
        okText: '删除', danger: true,
      });
      if (ok) {
        replaceTag(name);
        catalog.tags.splice(index, 1);
        updateTags();
      }
    }
  });

  suggestions.addEventListener('click', event => {
    const button = event.target.closest('[data-suggest]');
    if (!button) return;
    const index = Number(button.closest('li').dataset.suggestion);
    const [suggestion] = catalog.suggestions.splice(index, 1);
    if (button.dataset.suggest === 'accept') {
      if (!catalog.tags.includes(suggestion.name)) catalog.tags.push(suggestion.name);
      catalog.links.forEach(link => {
        if (suggestion.ids.includes(link.id) && !link.tags.includes(suggestion.name)) link.tags.push(suggestion.name);
      });
    }
    updateTags();
  });
  renderChapters();
  renderTags();
});
