Shell.ready(function () {
  'use strict';
  const { esc } = Shell;
  const list = document.querySelector('#record-list');
  const records = Flow.load('exports', Paper.exportSamples);
  document.querySelector('#record-count').textContent = `共 ${records.length} 次导出`;
  document.querySelector('#records-empty').hidden = !!records.length;
  list.innerHTML = records.map(record => `<tr data-id="${record.id}">
    <td class="flow-wrap"><strong>${esc(record.paper.title)}</strong></td>
    <td class="flow-data">${record.date}</td>
    <td><span class="meta-chip">${Paper.formatName[record.settings.format]}</span></td>
    <td class="flow-data">${record.paper.items.length} 道</td>
    <td class="flow-data">${Paper.total(record.paper)} 分</td>
    <td><div class="flow-actions">
      <a class="btn" href="export.html?snapshot=${encodeURIComponent(record.id)}">查看快照</a>
      <button type="button" class="btn btn-ghost" data-action="open">打开文件</button>
      <button type="button" class="btn btn-ghost" data-action="save">另存为</button>
      <button type="button" class="btn btn-ghost" data-action="copy">复制为新草稿</button>
    </div></td>
  </tr>`).join('');

  list.addEventListener('click', event => {
    const action = event.target.closest('[data-action]');
    if (!action) return;
    const record = records.find(entry => entry.id === action.closest('tr').dataset.id);
    if (action.dataset.action === 'copy') {
      const copy = Paper.copyDraft(record.paper);
      if (copy) location.href = 'paper-edit.html?id=' + encodeURIComponent(copy.id);
      return;
    }
    const files = Paper.files(record);
    const open = action.dataset.action === 'open';
    const openFile = file => Shell.toast(`将用系统默认程序打开 ${file.name}（演示）`);
    if (files.length === 1) {
      (open ? openFile : Paper.saveAs)(files[0]);
      return;
    }
    Shell.modal({
      title: open ? '打开文件（演示）' : '选择另存的文件',
      body: `<label class="flow-field">导出文件
        <select class="select">${files.map((file, i) => `<option value="${i}">${esc(file.name)}</option>`).join('')}</select>
      </label>`,
      okText: open ? '打开文件' : '继续',
      onOk: modal => {
        const file = files[Number(modal.querySelector('select').value)];
        if (open) openFile(file);
        else setTimeout(() => Paper.saveAs(file), 0);
      },
    });
  });
});
