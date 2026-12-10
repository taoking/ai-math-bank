Shell.ready(function () {
  'use strict';
  const { esc, icon, toast } = Shell;
  const url = new URL(location.href);
  const params = url.searchParams;
  const drafts = Flow.load('papers', Paper.draftSamples);
  const fromBasket = params.get('from') === 'basket';
  const needsDraft = fromBasket || params.has('new');
  const draftId = params.get('id');
  const existing = drafts.find(draft => draft.id === draftId);
  const paper = needsDraft ? Paper.create(fromBasket ? Shell.basket.ids() : []) : existing ?? Paper.create();
  const title = document.querySelector('#paper-title');
  const subtitle = document.querySelector('#paper-subtitle');
  const instructions = document.querySelector('#paper-instructions');
  const groups = document.querySelector('#paper-groups');
  const pages = document.querySelector('#preview');
  const exportLink = document.querySelector('#go-export');
  const saveStatus = document.querySelector('#save-status');
  const updatePreview = Paper.preview(pages, count => {
    document.querySelector('#page-count').textContent = `单栏 · ${count} 页`;
  });

  title.value = paper.title;
  subtitle.value = paper.subtitle;
  instructions.value = paper.instructions;
  document.querySelector('#add-questions').insertAdjacentHTML('afterbegin', icon('plus'));

  function save() {
    if (!Paper.storeDraft(paper)) {
      saveStatus.textContent = '草稿保存失败';
      return false;
    }
    saveStatus.textContent = '已保存 · ' + Flow.timestamp().slice(-5);
    return true;
  }

  if (!existing) {
    if (draftId) toast('未找到指定草稿，已打开空白组卷');
    if (save()) {
      url.search = '';
      url.searchParams.set('id', paper.id);
      history.replaceState(null, '', url);
    }
  } else {
    saveStatus.textContent = '已保存 · ' + paper.modified.slice(-5);
  }

  function refresh() {
    document.querySelector('#paper-total').textContent = `${paper.items.length} 道题 · 总分 ${Paper.total(paper)} 分`;
    exportLink.href = 'export.html?id=' + encodeURIComponent(paper.id);
    exportLink.classList.toggle('is-disabled', !paper.items.length);
    exportLink.setAttribute('aria-disabled', String(!paper.items.length));
    exportLink.tabIndex = paper.items.length ? 0 : -1;
    updatePreview(paper);
  }

  function summary(question) {
    const text = question.stem.join(' ');
    const firstSub = question.subs?.[0];
    return firstSub ? text + ' ' + firstSub.label + firstSub.lines[0] : text;
  }

  function hasEditedCopy(question) {
    const original = Shell.getQuestion(question.id);
    return original && ['stem', 'options', 'subs'].some(field =>
      JSON.stringify(question[field]) !== JSON.stringify(original[field]));
  }

  function renderGroups() {
    const sections = Paper.groups(paper);
    if (!sections.length) {
      groups.innerHTML = '<div class="flow-panel"><div class="state"><p class="empty-title">这份试卷还没有题目</p><p class="empty-text">从题库选择题目后，会按题型分组并自动编号。</p></div></div>';
      return;
    }
    groups.innerHTML = sections.map(group => `<section class="flow-panel">
      <header class="flow-head">
        <div class="editor-group-title">
          <h3>${esc(group.title)}${group.scoring ? '（' + group.scoring + '）' : ''}</h3>
          ${group.description ? `<p class="flow-muted">${esc(group.description)}</p>` : ''}
        </div>
        <button type="button" class="btn" data-group="${group.type}">编辑分组</button>
      </header>
      <ol class="flow-list">
      ${group.items.map((item, index) => `<li class="editor-row flow-drag" data-reorder="${item.question.id}" data-siblings="${group.type}">
        <span class="grip" title="拖动调整组内顺序" draggable="true">${icon('grip')}</span>
        <span class="basket-idx">${item.number}.</span>
        <span class="editor-summary paper-text" title="${esc(summary(item.question))}">${Shell.renderInline(summary(item.question))}</span>
        <label class="editor-score"><input class="input" type="number" min="0" max="1000" step="0.01" value="${item.score}" aria-label="第 ${item.number} 题分值">分</label>
        <div class="flow-actions editor-row-actions">
          <button type="button" class="icon-btn sm" data-action="up" aria-label="上移第 ${item.number} 题" ${index === 0 ? 'disabled' : ''}>${icon('up')}</button>
          <button type="button" class="icon-btn sm" data-action="down" aria-label="下移第 ${item.number} 题" ${index === group.items.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
          <button type="button" class="btn btn-ghost" data-action="edit">修改卷内副本</button>
          ${hasEditedCopy(item.question) ? '<span class="flow-status is-active">已改副本</span>' : ''}
          <button type="button" class="btn btn-ghost btn-danger-text flow-end" data-action="remove">移除</button>
        </div>
      </li>`).join('')}
      </ol>
    </section>`).join('');
  }

  function amend() {
    save();
    renderGroups();
    refresh();
  }

  document.querySelector('#paper-details').addEventListener('input', () => {
    paper.title = title.value.trim() || '未命名试卷';
    paper.subtitle = subtitle.value.trim();
    paper.instructions = instructions.value.trim();
    save();
    refresh();
  });

  groups.addEventListener('input', event => {
    const field = event.target;
    if (field.type !== 'number' || !field.value || !field.validity.valid) return;
    const row = field.closest('[data-reorder]');
    const item = paper.items.find(entry => entry.question.id === row.dataset.reorder);
    item.score = field.valueAsNumber;
    const group = Paper.groups(paper).find(section => section.type === item.question.type);
    row.closest('section').querySelector('h3').textContent = group.title + (group.scoring ? `（${group.scoring}）` : '');
    save();
    refresh();
  });

  groups.addEventListener('focusout', event => {
    const field = event.target;
    if (field.type !== 'number' || (field.value && field.validity.valid)) return;
    const item = paper.items.find(entry => entry.question.id === field.closest('[data-reorder]').dataset.reorder);
    if (item) field.value = item.score;
  });

  function move(from, to, after) {
    const index = paper.items.findIndex(item => item.question.id === from);
    const [item] = paper.items.splice(index, 1);
    const next = paper.items.findIndex(entry => entry.question.id === to);
    paper.items.splice(next + (after ? 1 : 0), 0, item);
    amend();
  }
  Flow.bindReorder(groups, move);

  groups.addEventListener('click', event => {
    const button = event.target.closest('[data-group], [data-action]');
    if (!button) return;
    if (button.dataset.group) {
      const section = Paper.groups(paper).find(group => group.type === button.dataset.group);
      Shell.modal({
        title: '编辑分组',
        body: `<div class="flow-stack"><label class="flow-field">分组标题<input class="input" name="title" maxlength="80" value="${esc(section.name)}"></label>
          <div class="flow-field"><label for="group-description">分组说明</label><textarea class="input" id="group-description" name="description" rows="3" maxlength="240">${esc(section.description)}</textarea></div></div>`,
        okText: '保存',
        onOk: modal => {
          paper.sections[section.type] = {
            title: modal.querySelector('[name=title]').value.trim(),
            description: modal.querySelector('[name=description]').value.trim(),
          };
          amend();
        },
      });
      return;
    }
    const id = button.closest('[data-reorder]').dataset.reorder;
    const item = paper.items.find(entry => entry.question.id === id);
    const action = button.dataset.action;
    if (action === 'up' || action === 'down') {
      const siblings = paper.items.filter(entry => entry.question.type === item.question.type);
      const after = action === 'down';
      const target = siblings[siblings.indexOf(item) + (after ? 1 : -1)];
      if (target) {
        move(id, target.question.id, after);
        const row = groups.querySelector(`[data-reorder="${id}"]`);
        const control = row.querySelector(`[data-action="${action}"]`);
        (control.disabled ? row.querySelector('input') : control).focus();
      }
    } else if (action === 'remove') {
      paper.items = paper.items.filter(entry => entry !== item);
      amend();
      toast('已从试卷移除该题');
    } else {
      editQuestion(item);
    }
  });

  function editQuestion(item) {
    const question = item.question;
    const options = (question.options || []).map((value, index) => `<label class="flow-field">选项 ${String.fromCharCode(65 + index)}
      <input class="input" data-option value="${esc(value)}" maxlength="160"></label>`).join('');
    const subs = (question.subs || []).map(({ label, lines }, index) => `<div class="flow-field">
      <label for="copy-sub-${index}">小问 ${esc(label)}</label>
      <textarea class="input" id="copy-sub-${index}" data-sub rows="2" maxlength="360">${esc(lines.join('\n'))}</textarea>
    </div>`).join('');
    Shell.modal({
      title: '修改卷内副本',
      body: `<div class="flow-stack">
        <p class="flow-note">只改本卷，不影响题库原题。行内公式用 $…$，填空用三个下划线。</p>
        <div class="flow-dialog-list flow-stack">
          <div class="flow-field"><label for="copy-stem">题干</label>
            <textarea class="input" id="copy-stem" rows="4" maxlength="600">${esc(question.stem.join('\n'))}</textarea>
          </div>${options}${subs}
        </div>
      </div>`,
      okText: '保存副本',
      onOk: modal => {
        const stem = modal.querySelector('#copy-stem');
        const optionInputs = [...modal.querySelectorAll('[data-option]')];
        const subInputs = [...modal.querySelectorAll('[data-sub]')];
        const empty = [stem, ...optionInputs, ...subInputs].find(field => !field.value.trim());
        if (empty) {
          toast('请填写题干、选项或小问的内容');
          empty.focus();
          return false;
        }
        question.stem = stem.value.trim().split('\n');
        optionInputs.forEach((field, index) => { question.options[index] = field.value.trim(); });
        subInputs.forEach((field, index) => { question.subs[index].lines = field.value.trim().split('\n'); });
        amend();
      },
    });
  }

  document.querySelector('#add-questions').addEventListener('click', () => {
    const available = MOCK.QUESTIONS.filter(q => !paper.items.some(item => item.question.id === q.id));
    const selected = new Set();
    const dialog = Shell.modal({
      title: '从题库添加题目',
      body: `<div class="flow-line picker-toolbar">
        <input class="input" type="search" aria-label="搜索题干" placeholder="搜索题干或来源标记">
        <select class="select" aria-label="题型"><option>全部题型</option>${Flow.options(MOCK.TYPES)}</select>
      </div><div class="flow-dialog-list"></div><p class="flow-muted" aria-live="polite"></p>`,
      okText: '加入试卷',
      onOk: () => {
        if (!selected.size) {
          toast('请先选择题目');
          return false;
        }
        paper.items.push(...Paper.itemsFor([...selected]));
        amend();
        toast(`已添加 ${selected.size} 道题`);
      },
    });
    const modal = document.querySelector('.modal-back .modal');
    const search = modal.querySelector('input');
    const filter = modal.querySelector('select');
    const choices = modal.querySelector('.flow-dialog-list');
    const selection = modal.querySelector('.flow-muted');
    function renderChoices() {
      const word = search.value.trim().toLowerCase();
      const matches = available.filter(q => (filter.value === '全部题型' || q.type === filter.value) &&
        (Shell.plainText(q) + (q.sourceMark || '')).toLowerCase().includes(word));
      choices.innerHTML = matches.map(q => `<label class="pop-row" title="${esc(summary(q))}">
        <input type="checkbox" class="check" value="${q.id}" ${selected.has(q.id) ? 'checked' : ''}>
        <span class="type-tag">${q.type}题</span><span class="picker-summary paper-text">${Shell.renderInline(summary(q))}</span>
      </label>`).join('') || '<p class="flow-note">没有可添加的匹配题目。</p>';
      selection.textContent = `已选 ${selected.size} 道`;
    }
    search.addEventListener('input', renderChoices);
    filter.addEventListener('change', renderChoices);
    choices.addEventListener('change', event => {
      const field = event.target;
      if (field.checked) selected.add(field.value);
      else selected.delete(field.value);
      selection.textContent = `已选 ${selected.size} 道`;
    });
    renderChoices();
    search.focus();
    dialog.then(ok => { if (ok) document.querySelector('#add-questions').focus(); });
  });

  exportLink.addEventListener('click', event => {
    if (!paper.items.length || !save()) event.preventDefault();
  });
  renderGroups();
  refresh();
});
