function clear(element) {
  element.replaceChildren();
}

export function renderPresetList(container, presets, currentId, onSelect) {
  clear(container);
  for (const preset of presets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'preset-card';
    button.dataset.presetId = preset.id;
    button.dataset.focusKey = `preset:${preset.id}`;
    button.setAttribute('aria-pressed', preset.id === currentId ? 'true' : 'false');

    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.name;
    const lesson = document.createElement('span');
    lesson.className = 'preset-lesson';
    lesson.textContent = preset.lesson;
    button.append(name, lesson);
    button.addEventListener('click', () => onSelect(preset.id));
    container.append(button);
  }
}

export function renderValidation(container, state) {
  clear(container);
  const errors = [];
  if (state.sourceError) {
    errors.push(`Source: ${state.sourceError}`);
  }
  if (state.testError) {
    errors.push(`Tests: ${state.testError}`);
  }
  if (errors.length === 0) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  const title = document.createElement('strong');
  title.textContent = 'Fix before running';
  const list = document.createElement('ul');
  for (const error of errors) {
    const item = document.createElement('li');
    item.textContent = error;
    list.append(item);
  }
  container.append(title, list);
}

export function renderEditorStats(element, label, text) {
  const lines = text.trim().length === 0 ? 0 : text.split('\n').length;
  const chars = text.length;
  element.textContent = `${lines} lines, ${chars} characters`;
  element.setAttribute('aria-label', `${label}: ${lines} lines and ${chars} characters`);
}

export function setEditorValues(sourceEditor, testEditor, source, tests) {
  sourceEditor.value = source;
  testEditor.value = tests;
}

export function setEditorBusy(sourceEditor, testEditor, busy) {
  sourceEditor.readOnly = busy;
  testEditor.readOnly = busy;
}
