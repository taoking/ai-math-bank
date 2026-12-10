Shell.ready(function () {
  'use strict';
  const { esc, icon } = Shell;
  const $ = selector => document.querySelector(selector);
  const params = new URLSearchParams(location.search);
  const snapshotId = params.get('snapshot');
  const draftId = params.get('id');
  const snapshot = snapshotId && Flow.load('exports', Paper.exportSamples).find(record => record.id === snapshotId);
  const draft = draftId && Flow.load('papers', Paper.draftSamples).find(paper => paper.id === draftId);
  const paper = snapshot?.paper ?? draft ?? ((!snapshotId && !draftId) ? Paper.sample : null);
  const returnLink = $('#export-return');
  if (snapshotId) {
    returnLink.href = 'exports.html';
    returnLink.textContent = '返回导出记录';
  } else if (draft) {
    returnLink.href = 'paper-edit.html?id=' + encodeURIComponent(draft.id);
  }
  if (!paper) {
    $('#export-title').textContent = snapshotId ? '未找到导出快照' : '未找到组卷草稿';
    $('.export-split').innerHTML = '<div class="state"><p class="empty-text">请返回列表重新选择。</p></div>';
    return;
  }

  const settings = { ...Paper.defaultSettings, ...snapshot?.settings };
  const fields = $('#export-settings');
  const formatFields = [...fields.querySelectorAll('[name=format]')];
  $('#export-title').textContent = paper.title;
  $('#paper-size').value = settings.size;
  $('#show-scores').value = settings.scores ? 'yes' : 'no';
  $('#answer-space').value = settings.space;
  $('#question-gap').value = settings.gap;
  formatFields.forEach(field => { field.checked = field.value === settings.format; });

  const changePreview = Paper.preview($('#preview'), count => {
    $('#preview-count').textContent = `共 ${count} 页`;
  });
  const button = $('#run-export');
  button.insertAdjacentHTML('afterbegin', icon('import'));
  const issues = $('#formula-check');
  const result = $('#export-result');
  const files = $('#result-files');
  let resultFiles = [];
  let running = false;
  const progress = $('#export-progress');

  // A fixture for the Word preflight demonstration. PDF does not use Word conversion.
  const fixture = { questionId: 'q09', latex: String.raw`\dfrac{1}{a}` };
  const problem = Paper.groups(paper).flatMap(group => group.items).find(item =>
    item.question.id === fixture.questionId && Shell.plainText(item.question).includes(`$${fixture.latex}$`));
  const wordIssues = problem ? [{ ...fixture, number: problem.number }] : [];
  const fallbackNotice = '这些公式将以 LaTeX 原文保留并标记。';

  function checkFormulas() {
    return settings.format === 'pdf' ? [] : wordIssues;
  }

  function render() {
    const formulaIssues = checkFormulas();
    $('#export-totals').innerHTML = `<span class="meta-chip">${paper.items.length} 道题</span><span class="meta-chip">总分 ${Paper.total(paper)} 分</span>`;
    if (formulaIssues.length) {
      issues.innerHTML = `<p class="flow-muted">${fallbackNotice}</p>` + formulaIssues.map(issue =>
        `<button type="button" class="flow-note is-warning export-issue" data-locate="${issue.questionId}">
          第 ${issue.number} 题有公式无法转换为 Word 公式
          <span><code>${esc(issue.latex)}</code> · 点击定位</span>
        </button>`).join('');
    } else {
      issues.innerHTML = `<p class="flow-note">${settings.format === 'pdf' ? '当前选择 PDF，无需转换为 Word 公式。' : '公式转换检查通过。'}</p>`;
    }
    button.disabled = running || !paper.items.length;
    progress.textContent = paper.items.length ? '' : '试卷没有题目，请先添加题目。';
    changePreview(paper, settings, formulaIssues);
  }

  function showFiles(record) {
    resultFiles = Paper.files(record);
    files.innerHTML = resultFiles.map((file, i) => `<li class="export-file" data-file="${i}">
      <strong class="flow-wrap">${esc(file.name)}</strong>
      <button type="button" class="btn" data-file-action="finder">在访达中显示</button>
      <button type="button" class="btn" data-file-action="save">另存为</button>
    </li>`).join('');
    result.hidden = false;
  }

  files.addEventListener('click', event => {
    const action = event.target.closest('[data-file-action]');
    if (!action) return;
    const file = resultFiles[Number(action.closest('[data-file]').dataset.file)];
    if (action.dataset.fileAction === 'save') Paper.saveAs(file);
    else Paper.showInFinder(file);
  });

  if (snapshot) {
    $('#export-mode').textContent = '导出快照 · 只读';
    fields.querySelectorAll('input, select').forEach(field => { field.disabled = true; });
    $('#preflight').hidden = true;
    $('#snapshot-info').hidden = false;
    $('#snapshot-meta').textContent = `${snapshot.date} · ${Paper.formatName[settings.format]} · ${paper.items.length} 道题 · ${Paper.total(paper)} 分`;
    $('#snapshot-copy').addEventListener('click', () => {
      const copy = Paper.copyDraft(paper);
      if (copy) location.href = 'paper-edit.html?id=' + encodeURIComponent(copy.id);
    });
    $('#result-title').textContent = '导出文件（演示）';
    showFiles(snapshot);
    changePreview(paper, settings, snapshot.wordFallbacks);
    return;
  }

  fields.addEventListener('change', () => {
    settings.size = $('#paper-size').value;
    settings.scores = $('#show-scores').value === 'yes';
    settings.space = $('#answer-space').value;
    settings.gap = $('#question-gap').value;
    settings.format = formatFields.find(field => field.checked).value;
    result.hidden = true;
    render();
  });
  issues.addEventListener('click', event => {
    const item = event.target.closest('[data-locate]');
    if (!item) return;
    const target = document.getElementById('preview-' + item.dataset.locate);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
    }
  });
  button.addEventListener('click', async () => {
    if (running || button.disabled) return;
    running = true;
    const editable = [...fields.querySelectorAll('input:not(:disabled), select:not(:disabled)')];
    editable.forEach(field => { field.disabled = true; });
    function unlock() {
      running = false;
      button.disabled = false;
      editable.forEach(field => { field.disabled = false; });
    }
    const wordFallbacks = checkFormulas();
    if (wordFallbacks.length && !await Shell.confirm({
      title: '确认 Word 导出', body: fallbackNotice, okText: '继续导出',
    })) {
      unlock();
      return;
    }
    button.disabled = true;
    result.hidden = true;
    progress.textContent = '正在生成导出示例…';
    const record = { id: Flow.id(), paper: structuredClone(paper), settings: { ...settings }, wordFallbacks, date: Flow.timestamp() };
    setTimeout(() => {
      const records = Flow.load('exports', Paper.exportSamples);
      unlock();
      if (!Flow.save('exports', [record, ...records])) {
        progress.textContent = '导出记录保存失败，请重试。';
        return;
      }
      progress.textContent = '已保存导出快照';
      showFiles(record);
      result.scrollIntoView({ block: 'nearest' });
    }, 500);
  });
  render();
});
