/* T003: draft and snapshot data, shared A4 rendering. */
(function () {
  'use strict';
  const { esc, renderInline, renderQuestionBody, figure, layoutOptions } = Shell;
  const defaultSettings = { size: 'normal', scores: true, space: 'medium', gap: 'normal', format: 'both' };
  const types = MOCK.TYPES;
  const numerals = ['一', '二', '三', '四', '五'];
  const scores = { 选择: 3, 填空: 3, 解答: 6, 判断: 2, 其他: 3 };

  function itemsFor(ids) {
    return ids.map(Shell.getQuestion).filter(Boolean).map(question => ({
      question: structuredClone(question), score: question.score ?? scores[question.type],
    }));
  }

  function create(ids = [], title = '未命名试卷') {
    return { id: Flow.id(), title, subtitle: '', instructions: '', modified: Flow.timestamp(), sections: {}, items: itemsFor(ids) };
  }

  const sample = {
    ...create(['q03', 'q04', 'q10', 'q14', 'q01', 'q05', 'q09', 'q16', 'q19', 'q12', 'q20', 'q21', 'q22', 'q23'], '七年级上册 · 期中复习卷'),
    id: 'midterm', subtitle: '有理数与整式专项练习',
    instructions: '请认真审题。解答题请写出必要的计算过程。',
    sections: { 解答: { description: '写出解题过程，并在必要处说明理由。' } },
    modified: '2026-12-10 09:42',
  };
  const draftSamples = [
    sample,
    { ...create(['q01', 'q03', 'q11', 'q12', 'q13', 'q25'], '第一章 · 有理数随堂练习'), id: 'rational', modified: '2026-12-09 17:35' },
    { ...create(['q16', 'q17', 'q18', 'q19', 'q22', 'q23'], '代数式与整式 · 课后巩固'), id: 'algebra', modified: '2026-12-08 14:10' },
  ];
  const exportSamples = [
    { id: 'rational-pdf', paper: draftSamples[1], settings: { ...defaultSettings, format: 'pdf' }, date: '2026-12-09 17:48' },
    { id: 'algebra-both', paper: draftSamples[2], settings: { ...defaultSettings }, date: '2026-12-08 15:26' },
  ];

  function sectionName(title = '') {
    return title.replace(/^[一二三四五六七八九十]+、\s*/, '');
  }

  function storeDraft(paper) {
    const drafts = Flow.load('papers', draftSamples).filter(draft => draft.id !== paper.id);
    const sections = Object.fromEntries(Object.entries(paper.sections).map(([type, section]) => [
      type, section.title ? { ...section, title: sectionName(section.title) } : section,
    ]));
    const updated = { ...paper, sections, modified: Flow.timestamp() };
    return Flow.save('papers', [updated, ...drafts]);
  }

  function copyDraft(paper) {
    const copy = { ...structuredClone(paper), id: Flow.id(), title: paper.title + '（副本）' };
    return storeDraft(copy) ? copy : null;
  }

  function total(paper) {
    return Number(paper.items.reduce((sum, item) => sum + item.score, 0).toFixed(2));
  }

  function groups(paper) {
    let number = 0;
    return types.map(type => ({
      type, items: paper.items.filter(item => item.question.type === type),
    })).filter(group => group.items.length).map((group, index) => {
      const section = paper.sections[group.type] ?? {};
      const nominal = group.items[0].score;
      const name = sectionName(section.title) || `${group.type}题`;
      return {
        ...group, name, title: `${numerals[index]}、${name}`,
        description: section.description || '',
        scoring: group.items.every(item => item.score === nominal) ? `每题 ${nominal} 分` : '',
        items: group.items.map(item => ({ ...item, number: ++number })),
      };
    });
  }

  const formatName = { word: 'Word', pdf: 'PDF', both: 'Word + PDF' };

  function files(record) {
    const extensions = { word: ['docx'], pdf: ['pdf'], both: ['docx', 'pdf'] };
    return extensions[record.settings.format].map(ext => ({
      ext, name: record.paper.title.replace(/[\\/:*?"<>|]/g, '－') + '.' + ext,
    }));
  }

  function saveAs(file) {
    Shell.modal({
      title: '另存为（演示）',
      body: `<label class="flow-field">文件名<input class="input" value="${esc(file.name)}" required></label>`,
      okText: '演示另存',
      onOk: modal => {
        if (!modal.querySelector('input').value.trim()) {
          Shell.toast('请输入文件名');
          return false;
        }
        Shell.toast('已完成另存为演示');
      },
    });
  }

  function showInFinder(file) {
    Shell.modal({
      title: '在访达中显示（演示）',
      body: `<p class="flow-wrap">MathBank / exports / ${esc(file.name)}</p>`,
      okText: '关闭',
    });
  }

  function preview(container, onLayout) {
    let paper, settings, wordFallbacks;
    let previousWidth = 0;
    let frame;
    const schedule = () => {
      if (!paper) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(render);
    };
    if (window.ResizeObserver) {
      new ResizeObserver(entries => {
        const width = entries[0].contentRect.width;
        if (width === previousWidth) return;
        previousWidth = width;
        schedule();
      }).observe(container);
    }
    if (document.fonts) {
      document.fonts.ready.then(schedule);
      document.fonts.addEventListener('loadingdone', schedule);
    }

    function render() {
      container.dataset.paperSize = settings.size;
      container.dataset.answerSpace = settings.space;
      container.dataset.questionGap = settings.gap;
      container.replaceChildren();
      const pages = [];
      let content;
      let itemCount = 0;
      function newPage() {
        const page = document.createElement('article');
        page.className = 'flow-a4';
        page.innerHTML = '<div class="flow-a4-content"></div><footer class="flow-a4-footer">第 ' + (pages.length + 1) + ' 页</footer>';
        container.append(page);
        pages.push(page);
        content = page.firstElementChild;
        itemCount = 0;
      }
      newPage();
      const subtitle = paper.subtitle ? `<p>${esc(paper.subtitle)}</p>` : '';
      const instructions = paper.instructions ? `<p class="flow-a4-instructions">${esc(paper.instructions)}</p>` : '';
      content.innerHTML = `<header class="flow-a4-header"><h2>${esc(paper.title || '未命名试卷')}</h2>
        ${subtitle}<p>满分 ${total(paper)} 分</p>${instructions}</header>`;

      for (const group of groups(paper)) {
        for (const [index, item] of group.items.entries()) {
          const entry = document.createElement('div');
          entry.className = 'flow-a4-entry';
          const scoring = settings.scores && group.scoring ? `（${group.scoring}）` : '';
          const heading = `<h3 class="flow-a4-group">${esc(group.title)}${scoring}</h3>`;
          const desc = group.description ? `<p class="flow-a4-description">${esc(group.description)}</p>` : '';
          const diagram = item.question.figure ? `<figure class="q-fig">${figure(item.question.figure)}</figure>` : '';
          const points = settings.scores ? `<span class="flow-a4-score">（${item.score} 分）</span>` : '';
          const space = group.type === '解答' ? '<div class="flow-a4-space"></div>' : '';
          let body = renderQuestionBody(item.question);
          for (const { questionId, latex } of wordFallbacks) {
            if (questionId !== item.question.id) continue;
            const rendered = renderInline(`$${latex}$`);
            const source = `<mark class="tex-error" title="Word 公式无法转换，保留 LaTeX 原文"><code>${esc(latex)}</code></mark>`;
            body = body.replaceAll(rendered, () => source);
          }
          const question = `<div class="flow-a4-item" id="preview-${item.question.id}" tabindex="-1">
            <span>${item.number}.</span><div><div class="q-body">${body}</div>
            ${points}${diagram}${space}</div></div>`;
          entry.innerHTML = (index === 0 ? heading + desc : '') + question;
          content.append(entry);
          layoutOptions(entry);
          // Keep each question and its section heading together across page breaks.
          if (itemCount && content.scrollHeight > content.clientHeight) {
            entry.remove();
            newPage();
            if (index > 0) entry.insertAdjacentHTML('afterbegin', `<h3 class="flow-a4-group">${esc(group.title)}（续）</h3>`);
            content.append(entry);
            layoutOptions(entry);
          }
          itemCount++;
        }
      }
      pages.forEach((page, index) => {
        page.lastElementChild.textContent = `第 ${index + 1} 页 / 共 ${pages.length} 页`;
      });
      if (onLayout) onLayout(pages.length);
    }
    return (draft, choices = defaultSettings, fallbacks = []) => {
      paper = draft;
      settings = choices;
      wordFallbacks = fallbacks;
      schedule();
    };
  }

  window.Paper = {
    create, itemsFor, storeDraft, copyDraft, groups, total, preview, files, formatName,
    saveAs, showInFinder, sample, defaultSettings, draftSamples, exportSamples,
  };
})();
