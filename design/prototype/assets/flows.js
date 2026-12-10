/* T003: common helpers for the workflow prototype. */
(function () {
  'use strict';

  const layoutServices = ['MinerU', 'PP-StructureV3'];
  const modelServices = ['通义千问', 'DeepSeek'];

  function load(key, fallback) {
    try {
      const stored = localStorage.getItem('proto.t003.' + key);
      if (stored !== null) return JSON.parse(stored);
    } catch (error) { /* Storage may be unavailable on file URLs. */ }
    return structuredClone(fallback);
  }

  function save(key, value) {
    try {
      localStorage.setItem('proto.t003.' + key, JSON.stringify(value));
      return true;
    } catch (error) {
      Shell.toast('浏览器无法保存原型数据');
      return false;
    }
  }

  function serviceDefaults() {
    return load('services', { layout: layoutServices[0], model: modelServices[0] });
  }

  function options(values, selected) {
    return values.map(value => `<option${value === selected ? ' selected' : ''}>${Shell.esc(value)}</option>`).join('');
  }

  function timestamp(date = new Date()) {
    return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  }

  function nameDialog(title, label, initial, onSave) {
    return Shell.modal({
      title,
      body: `<label class="flow-field">${Shell.esc(label)}<input class="input" maxlength="80" value="${Shell.esc(initial)}"></label>`,
      okText: '保存',
      onOk: modal => {
        const field = modal.querySelector('input');
        const value = field.value.trim();
        if (!value) {
          field.focus();
          Shell.toast('请输入' + label);
          return false;
        }
        return onSave(value);
      },
    });
  }

  // Reorder only rows sharing a sibling list, matching the item and chapter hierarchies.
  function bindReorder(root, onMove) {
    let source = null;
    let target = null;
    function clearTarget() {
      if (target) target.classList.remove('flow-drop-before', 'flow-drop-after');
      target = null;
    }
    function clear() {
      clearTarget();
      if (source) source.classList.remove('is-dragging');
      source = null;
    }
    root.addEventListener('dragstart', event => {
      const handle = event.target.closest('[draggable="true"]');
      if (!handle) return;
      source = handle.closest('[data-reorder]');
      if (!source) return;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', source.dataset.reorder);
      source.classList.add('is-dragging');
    });
    root.addEventListener('dragover', event => {
      if (!source) return;
      const row = event.target.closest('[data-reorder]');
      clearTarget();
      if (!row || row === source || row.dataset.siblings !== source.dataset.siblings) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      target = row;
      const rect = row.getBoundingClientRect();
      row.classList.add(event.clientY < rect.top + rect.height / 2 ? 'flow-drop-before' : 'flow-drop-after');
    });
    root.addEventListener('drop', event => {
      if (!target || !target.contains(event.target)) return;
      event.preventDefault();
      const from = source.dataset.reorder;
      const to = target.dataset.reorder;
      const after = target.classList.contains('flow-drop-after');
      clear();
      onMove(from, to, after);
    });
    root.addEventListener('dragend', clear);
  }

  window.Flow = {
    load, save, timestamp, nameDialog, options, bindReorder,
    layoutServices, modelServices, serviceDefaults,
    id: () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2),
  };
})();
