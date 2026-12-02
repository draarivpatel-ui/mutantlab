function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

export function renderReportPanel(container, state, callbacks) {
  container.replaceChildren();
  if (!state.report || state.status !== 'complete') {
    container.append(make('p', 'empty-copy', 'A completed run creates a deterministic JSON report and standalone HTML summary report.'));
    return;
  }

  const hashLine = make('p', 'report-hash');
  hashLine.textContent = `Report hash: ${state.report.reportHash}`;
  const note = make('p', 'report-note');
  note.textContent = 'The hash excludes timing measurements, so identical inputs produce identical report hashes across independent runs.';
  const actions = make('div', 'report-actions');

  const jsonButton = make('button', 'secondary-action', 'Export JSON report');
  jsonButton.type = 'button';
  jsonButton.dataset.focusKey = 'export-json';
  jsonButton.addEventListener('click', callbacks.onExportJson);
  const htmlButton = make('button', 'secondary-action', 'Export HTML report');
  htmlButton.type = 'button';
  htmlButton.dataset.focusKey = 'export-html';
  htmlButton.addEventListener('click', callbacks.onExportHtml);
  actions.append(jsonButton, htmlButton);
  container.append(hashLine, note, actions);
}
