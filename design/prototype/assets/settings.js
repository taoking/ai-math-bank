Shell.ready(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const { esc, icon, toast } = Shell;
  const providers = [
    { id: 'qwen', name: Flow.modelServices[0], role: '大模型', model: 'qwen-vl-max', status: '连接正常', endpoint: '国内' },
    { id: 'deepseek', name: Flow.modelServices[1], role: '大模型', model: 'deepseek-flash', status: '尚未测试', endpoint: '国际' },
    { id: 'mineru', name: Flow.layoutServices[0], role: '版面引擎', model: 'vlm', status: '连接正常', endpoint: '国内' },
    { id: 'paddle', name: Flow.layoutServices[1], role: '版面引擎', model: 'PP-StructureV3', status: '尚未配置', endpoint: '国内' },
  ];
  const serviceCards = $('#service-cards');
  const configuration = Flow.load('service-config', {});
  const defaults = Flow.serviceDefaults();
  $('#default-layout').innerHTML = Flow.options(Flow.layoutServices, defaults.layout);
  $('#default-model').innerHTML = Flow.options(Flow.modelServices, defaults.model);
  $('#service-defaults').addEventListener('change', () => {
    const values = { layout: $('#default-layout').value, model: $('#default-model').value };
    $('#defaults-status').textContent = Flow.save('services', values) ? '已保存，适用于新导入文件' : '保存失败';
  });

  serviceCards.innerHTML = providers.map(provider => {
    const config = configuration[provider.id] ?? provider;
    return `<section class="flow-panel" data-service="${provider.id}" data-has-demo-key="${provider.status !== '尚未配置'}">
      <header class="flow-head">
        <div class="flow-line"><h3>${provider.name}</h3><span class="meta-chip">${provider.role}</span></div>
        <span class="flow-status${provider.status === '连接正常' ? ' is-complete' : ''}" role="status">${provider.status}</span>
      </header>
      <div class="flow-pad service-fields">
        <label class="flow-field">API Key<input class="input" name="key" type="password" autocomplete="off"
          placeholder="${provider.status === '尚未配置' ? '输入演示用 API Key' : '••••••••••••'}"></label>
        <div class="flow-grid">
          <label class="flow-field">接入点<select class="select" name="endpoint">${Flow.options(['国内', '国际', '自定义'], config.endpoint)}</select></label>
          <label class="flow-field">模型<input class="input" name="model" value="${esc(config.model)}"></label>
        </div>
        <label class="flow-field" ${config.endpoint === '自定义' ? '' : 'hidden'}>接入点地址
          <input class="input" name="address" type="url" value="${esc(config.address || '')}" placeholder="https://">
        </label>
        <div class="flow-actions">
          <button class="btn" type="button" data-test>测试连接</button>
          <span class="flow-muted" data-test-note></span>
        </div>
      </div>
    </section>`;
  }).join('');
  serviceCards.addEventListener('change', event => {
    const field = event.target;
    const card = field.closest('[data-service]');
    if (field.name === 'key') return;
    const endpoint = card.querySelector('[name=endpoint]').value;
    const address = card.querySelector('[name=address]');
    address.closest('label').hidden = endpoint !== '自定义';
    configuration[card.dataset.service] = { endpoint, model: card.querySelector('[name=model]').value.trim(), address: address.value.trim() };
    if (Flow.save('service-config', configuration)) toast('已保存演示配置');
  });
  serviceCards.addEventListener('click', event => {
    const button = event.target.closest('[data-test]');
    if (!button) return;
    const card = button.closest('[data-service]');
    const status = card.querySelector('[role=status]');
    const note = card.querySelector('[data-test-note]');
    const key = card.querySelector('[name=key]');
    const address = card.querySelector('[name=address]');
    const model = card.querySelector('[name=model]');
    const isCustom = card.querySelector('[name=endpoint]').value === '自定义';
    let error = '';
    if (card.dataset.hasDemoKey === 'false' && !key.value.trim()) error = '请填写演示用 API Key';
    else if (isCustom && (!address.value || !address.validity.valid || !/^https?:\/\//i.test(address.value))) error = '请填写有效的接入点地址';
    else if (!model.value.trim()) error = '请填写模型';
    button.disabled = true;
    status.className = 'flow-status is-active';
    status.textContent = '测试中…';
    note.textContent = '';
    setTimeout(() => {
      status.className = 'flow-status ' + (error ? 'is-error' : 'is-complete');
      status.textContent = error ? '连接失败（演示）' : '连接成功（演示）';
      note.textContent = error;
      button.disabled = false;
      key.value = '';
      if (!error) {
        card.dataset.hasDemoKey = 'true';
        key.placeholder = '••••••••••••';
      }
    }, 450);
  });

  const tools = [
    { id: 'libreoffice', name: 'LibreOffice', usage: '转换旧版 Word 和生成原文对照页', path: '/Applications/LibreOffice.app/Contents/MacOS/soffice' },
    { id: 'pandoc', name: 'Pandoc', usage: '生成 Word 原生公式', path: '' },
  ];
  const paths = Flow.load('tool-paths', {});
  const toolsPanel = $('#tools');
  toolsPanel.innerHTML = tools.map(tool => {
    const path = paths[tool.id] ?? tool.path;
    return `<section class="tools-item" data-tool="${tool.id}">
      <div class="flow-line"><h3>${tool.name}</h3><span class="flow-status ${path ? 'is-complete' : 'is-warning'}" role="status">${path ? '已检测到' : '未检测到'}</span></div>
      <p class="flow-muted">${tool.usage}</p>
      <label class="flow-field">可执行文件路径
        <input class="input" value="${esc(path)}" placeholder="输入或粘贴可执行文件路径">
      </label>
      <div class="flow-actions"><button class="btn" type="button" data-detect>重新检测</button></div>
    </section>`;
  }).join('');
  toolsPanel.addEventListener('click', event => {
    if (!event.target.closest('[data-detect]')) return;
    const row = event.target.closest('[data-tool]');
    const path = row.querySelector('input').value.trim();
    paths[row.dataset.tool] = path;
    const detected = Boolean(path);
    Flow.save('tool-paths', paths);
    const status = row.querySelector('[role=status]');
    status.className = 'flow-status ' + (detected ? 'is-complete' : 'is-warning');
    status.textContent = detected ? '已检测到（演示）' : '未检测到（演示）';
  });

  const backup = Flow.load('backup', { last: '2026-12-08 17:05', reminder: '7' });
  const reminder = $('#backup-reminder');
  function showBackupTime() { $('#backup-time').textContent = '上次备份 · ' + backup.last; }
  function recordBackup() {
    backup.last = Flow.timestamp();
    if (Flow.save('backup', backup)) showBackupTime();
  }
  reminder.value = backup.reminder;
  reminder.addEventListener('change', () => {
    backup.reminder = reminder.value;
    if (Flow.save('backup', backup)) toast('已保存备份提醒周期');
  });
  $('#backup').addEventListener('click', () => {
    Shell.confirm({
      title: '一键备份（演示）',
      body: '将题库与资料打包到 MathBank / backups。系统凭据不随备份导出。',
      okText: '开始演示',
    }).then(ok => { if (ok) recordBackup(); });
  });
  const backupFile = $('#backup-file');
  $('#restore').addEventListener('click', () => {
    Shell.modal({
      title: '从备份恢复（演示）',
      body: '<p>恢复前会先备份当前题库。可以选取 ZIP 文件，或用示例备份演示。</p><div class="state-actions"><button class="btn" type="button" data-select-backup>选择 ZIP 文件</button></div>',
      okText: '使用示例备份',
      onOk: () => setTimeout(() => confirmRestore('MathBank-示例备份.zip'), 0),
    });
    $('[data-select-backup]').addEventListener('click', () => {
      backupFile.click();
    });
  });
  backupFile.addEventListener('change', () => {
    const file = backupFile.files[0];
    backupFile.value = '';
    if (!file) return;
    document.querySelector('.modal-back [data-cancel]')?.click();
    confirmRestore(file.name);
  });
  function confirmRestore(name) {
    Shell.confirm({
      title: '确认恢复备份（演示）？', body: `将从“${name}”恢复数据。恢复操作将先备份目前的题库与资料。`,
      okText: '演示恢复', danger: true,
    }).then(ok => {
      if (!ok) return;
      recordBackup();
      toast('已演示恢复前备份和恢复流程');
    });
  }
  $('#appearance').addEventListener('click', event => {
    const button = event.target.closest('[data-theme-choice]');
    if (button) Shell.setTheme(button.dataset.themeChoice);
  });
  showBackupTime();
});
