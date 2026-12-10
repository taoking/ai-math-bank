Shell.ready(function () {
  'use strict';
  const { esc, icon, toast } = Shell;
  const $ = selector => document.querySelector(selector);
  const defaults = Flow.serviceDefaults();
  const past = [
    { name: '7期中药卷--2026年.pdf', date: '2026-12-10 09:08', count: 48, stored: 12,
      sha256: 'b013f46efd0dbbb67ace5cb4732f7dab749e229224cdd1d295f1bad8d9db9367' },
    { name: '七上有理数专题.doc', date: '2026-12-09 15:24', count: 25, stored: 25 },
    { name: '整式计算练习.docx', date: '2026-12-08 13:48', count: 18, stored: 16 },
  ];
  const fixtureFiles = [
    { name: '七上课堂练习.docx', pages: 6 },
    { name: '七上期中复习资料.pdf', pages: 27, sha256: past[0].sha256 },
    { name: '作业第3页.jpg', pages: 1 },
  ];
  const tasks = [
    { name: '七上单元练习.docx', status: 'queued', progress: 0, count: 0 },
    { name: '有理数计算补充.doc', status: 'running', progress: 1, count: 0 },
    { name: '整式课后练习.pdf', status: 'partial', progress: 3, failedStep: 2, count: 6, note: '第 3 页切题失败，已生成 6 道待审核题。' },
    { name: '作业第3页.jpg', status: 'failed', progress: 1, count: 0, note: '版面解析服务未响应。' },
    { name: past[0].name, status: 'done', progress: 4, count: 36 },
  ].map(task => ({ layout: defaults.layout, model: defaults.model, id: Flow.id(), ...task }));
  const states = {
    queued: ['排队', ''], running: ['进行中', 'is-active'], partial: ['部分成功', 'is-warning'],
    failed: ['失败', 'is-error'], done: ['完成', 'is-complete'],
  };
  const allowed = ['doc', 'docx', 'pdf', 'png', 'jpg'];
  let pending = [];
  let staging = 0;
  const fileInput = $('#choose-files');
  const drop = $('#drop-zone');
  const tasksList = $('#tasks');
  const table = $('#pending-files');
  const start = $('#start-import');
  const reviewLink = $('#review-link');
  $('#drop-icon').innerHTML = icon('import');
  $('#browse').addEventListener('click', () => fileInput.click());
  function extension(name) { return name.split('.').at(-1).toLowerCase(); }
  function isWord(name) { return ['doc', 'docx'].includes(extension(name)); }

  async function stage(files) {
    staging++;
    updateStart();
    const supported = files.filter(file => allowed.includes(extension(file.name)));
    const results = await Promise.allSettled(supported.map(async file => {
      const type = extension(file.name);
      let sha256 = file.sha256;
      if (file instanceof File) {
        const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      }
      return { name: file.name, type, sha256, pages: file.pages ?? (['png', 'jpg'].includes(type) ? 1 : null) };
    }));
    for (const { status, value: file } of results) {
      if (status !== 'fulfilled' || pending.some(entry => entry.name === file.name && entry.sha256 === file.sha256)) continue;
      const repeated = file.sha256 && past.find(row => row.sha256 === file.sha256);
      pending.push({ ...file, id: Flow.id(), repeated, keep: false, layout: defaults.layout, model: defaults.model });
    }
    const rejected = files.length - supported.length;
    const unreadable = results.filter(result => result.status === 'rejected').length;
    const notices = [];
    if (rejected) notices.push(`已跳过 ${rejected} 个格式不支持的文件`);
    if (unreadable) notices.push(`已跳过 ${unreadable} 个无法校验内容的文件`);
    if (notices.length) toast(notices.join('，'));
    staging--;
    renderPending();
    if (pending.length) $('#pending').scrollIntoView({ block: 'nearest' });
  }

  function updateStart() {
    start.disabled = staging > 0 || !pending.some(file => !file.repeated || file.keep);
  }

  function renderPending() {
    $('#pending').hidden = !pending.length;
    updateStart();
    table.innerHTML = pending.map(file => `<tr data-id="${file.id}">
      <td class="flow-wrap"><strong>${esc(file.name)}</strong>
        ${file.repeated ? `<div class="pending-duplicate"><span class="flow-status is-warning">内容与已导入的《${esc(file.repeated.name)}》相同</span>
        <label class="flow-line"><input class="check" type="checkbox" data-key="keep" ${file.keep ? 'checked' : ''}>仍然导入</label></div>` : ''}
      </td>
      <td><span class="meta-chip">${file.type.toUpperCase()}</span> ${file.pages ? file.pages + ' 页' : '页数待解析'}</td>
      <td>${isWord(file.name) ? 'Word 直接读取' : (file.type === 'pdf' ? 'PDF' : '图片') + ' 版面引擎 + 大模型'}</td>
      <td>${isWord(file.name) ? '<span class="flow-muted">无需版面引擎</span>' :
        `<select class="select sm" aria-label="${esc(file.name)}的版面引擎" data-key="layout">${Flow.options(Flow.layoutServices, file.layout)}</select>`}</td>
      <td><select class="select sm" aria-label="${esc(file.name)}的大模型" data-key="model">${Flow.options(Flow.modelServices, file.model)}</select></td>
      <td><button type="button" class="btn btn-ghost" data-remove>移除</button></td>
    </tr>`).join('');
  }

  function renderTasks() {
    const active = tasks.filter(task => ['queued', 'running'].includes(task.status)).length;
    $('#task-summary').textContent = `原型演示 · ${active} 个排队或进行中`;
    const badge = document.querySelector('.nav-item[href="import.html"] .nav-badge');
    badge.textContent = active;
    badge.title = `${active} 个导入任务排队或进行中`;
    badge.hidden = !active;
    tasksList.innerHTML = tasks.map(task => {
      const [label, tone] = states[task.status];
      const word = isWord(task.name);
      const steps = [
        word && extension(task.name) === 'doc' ? '转换文档' : '准备文档',
        word ? '读取公式' : '版面与公式识别', '切题', '生成待审核',
      ];
      const stepHtml = steps.map((step, index) => {
        let cls = index < task.progress ? 'is-done' : '';
        if (index === task.progress && task.status === 'running') cls = 'is-current';
        if (['partial', 'failed'].includes(task.status) && index === (task.failedStep ?? task.progress)) cls = 'is-interrupted';
        return `<li class="task-step ${cls}">${step}<span class="sr-only">${cls === 'is-done' ? '（已完成）' : cls === 'is-current' ? '（进行中）' : cls === 'is-interrupted' ? '（中断）' : '（未开始）'}</span></li>`;
      }).join('');
      const restart = task.status === 'partial' || task.status === 'failed';
      const canRun = ['queued', 'running'].includes(task.status) && !task.scheduled;
      return `<li class="task-row" data-id="${task.id}">
        <div class="task-file"><strong class="flow-wrap">${esc(task.name)}</strong>
          <span class="flow-muted">${word ? 'Word 直接读取' : esc(task.layout)} · ${esc(task.model)}</span></div>
        <div class="task-progress"><ol class="flow-list task-steps">${stepHtml}</ol>
          ${task.note ? `<p class="flow-muted">${esc(task.note)}</p>` : ''}</div>
        <div class="flow-actions task-actions">
          <span class="flow-status ${tone}">${label}</span>
          ${(task.count && restart) || task.status === 'done' ? '<span data-review></span>' : ''}
          ${restart ? `<button class="btn" type="button" data-run>${task.status === 'partial' ? '重试失败部分' : '重试'}</button>` : ''}
          ${canRun ? '<button class="btn btn-ghost" type="button" data-run>开始演示</button>' : ''}
        </div>
      </li>`;
    }).join('');
    for (const task of tasks) {
      const slot = tasksList.querySelector(`[data-id="${task.id}"] [data-review]`);
      if (!slot) continue;
      const link = reviewLink.content.firstElementChild.cloneNode(true);
      link.href += '?source=' + encodeURIComponent(task.name);
      link.textContent = `去审核（${task.count} 道）`;
      slot.replaceWith(link);
    }
    $('#import-history').innerHTML = past.map(row => `<tr>
      <td class="flow-wrap">${esc(row.name)}</td><td class="flow-data">${row.date}</td>
      <td>${row.count} 道</td><td>${row.stored} 道</td></tr>`).join('');
  }

  function advance(task) {
    if (task.scheduled) return;
    task.scheduled = true;
    task.note = '';
    function next() {
      task.status = 'running';
      if (task.progress === 4) {
        task.status = 'done';
        task.scheduled = false;
        task.count = task.count ? task.count + 3 : (isWord(task.name) ? 12 : 9);
        past.unshift({ name: task.name, sha256: task.sha256, date: Flow.timestamp(), count: task.count, stored: 0 });
        renderTasks();
        return;
      }
      renderTasks();
      setTimeout(() => { task.progress++; next(); }, 550);
    }
    setTimeout(next, 320);
  }

  fileInput.addEventListener('change', () => { stage([...fileInput.files]); fileInput.value = ''; });
  $('#import-samples').addEventListener('click', () => stage(fixtureFiles));
  document.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
  document.addEventListener('drop', event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
  drop.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    drop.classList.add('is-over');
  });
  drop.addEventListener('dragleave', event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-over');
  });
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('is-over');
    stage([...event.dataTransfer.files]);
  });

  table.addEventListener('change', event => {
    const { target } = event;
    const file = pending.find(row => row.id === target.closest('tr').dataset.id);
    file[target.dataset.key] = target.type === 'checkbox' ? target.checked : target.value;
    updateStart();
  });
  table.addEventListener('click', event => {
    const button = event.target.closest('[data-remove]');
    if (!button) return;
    pending = pending.filter(file => file.id !== button.closest('tr').dataset.id);
    renderPending();
  });
  start.addEventListener('click', () => {
    const fresh = pending.filter(file => !file.repeated || file.keep).map(file => ({
      ...file, status: 'queued', progress: 0, count: 0,
    }));
    const skipped = pending.length - fresh.length;
    tasks.unshift(...fresh);
    fresh.forEach(advance);
    pending = [];
    renderPending();
    renderTasks();
    if (skipped) toast(`已跳过 ${skipped} 个重复文件`);
  });
  tasksList.addEventListener('click', event => {
    const button = event.target.closest('[data-run]');
    if (!button) return;
    const task = tasks.find(row => row.id === button.closest('li').dataset.id);
    if (task.failedStep !== undefined) task.progress = task.failedStep;
    advance(task);
    renderTasks();
  });
  renderTasks();
});
