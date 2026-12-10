Shell.ready(function () {
  'use strict';
  const list = document.querySelector('#drafts');
  document.querySelector('#new-paper').insertAdjacentHTML('afterbegin', Shell.icon('plus'));
  let drafts = Flow.load('papers', Paper.draftSamples);

  function render() {
    document.querySelector('#draft-count').textContent = `共 ${drafts.length} 份`;
    list.className = drafts.length ? 'draft-grid' : 'flow-panel';
    if (!drafts.length) {
      list.innerHTML = '<div class="state"><p class="empty-title">还没有组卷草稿</p><p class="empty-text">新建空白试卷，或从选题篮生成组卷。</p></div>';
      return;
    }
    list.innerHTML = drafts.map(paper => `<article class="flow-panel flow-pad draft-card" data-id="${paper.id}">
      <div class="flow-line draft-title">${Shell.icon('papers')}<h3>${Shell.esc(paper.title)}</h3></div>
      <dl class="draft-metrics">
        <div><dt class="flow-muted">题数</dt><dd>${paper.items.length} <span>道</span></dd></div>
        <div><dt class="flow-muted">总分</dt><dd>${Paper.total(paper)} <span>分</span></dd></div>
      </dl>
      <p class="flow-muted flow-data">最后修改 · ${paper.modified}</p>
      <div class="flow-actions">
        <a class="btn btn-primary" href="paper-edit.html?id=${encodeURIComponent(paper.id)}">继续编辑</a>
        <button type="button" class="btn" data-action="copy">复制</button>
        <button type="button" class="btn btn-ghost btn-danger-text flow-end" data-action="delete">删除</button>
      </div>
    </article>`).join('');
  }

  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const paper = drafts.find(draft => draft.id === button.closest('article').dataset.id);
    if (button.dataset.action === 'copy') {
      if (Paper.copyDraft(paper)) {
        drafts = Flow.load('papers', Paper.draftSamples);
        render();
        Shell.toast('已复制为新草稿');
      }
      return;
    }
    if (await Shell.confirm({
      title: '删除组卷草稿？', body: `将删除《${paper.title}》。已导出的快照仍可查看。`, okText: '删除', danger: true,
    })) {
      const remaining = Flow.load('papers', Paper.draftSamples).filter(draft => draft.id !== paper.id);
      if (Flow.save('papers', remaining)) {
        drafts = remaining;
        render();
        Shell.toast('已删除草稿');
      }
    }
  });
  render();
});
