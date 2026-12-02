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

function outcomeText(row) {
  if (row.outcome === 'killed' && row.firstFailure) {
    return `killed by ${row.firstFailure.testName}`;
  }
  return row.outcome;
}

export function renderRunStatus(container, state) {
  container.replaceChildren();
  const status = make('div', 'run-status');
  const statusText = make('p', 'run-status-text');
  if (state.status === 'running') {
    statusText.textContent = state.progress.total
      ? `Running mutant workers: ${state.progress.completed} of ${state.progress.total}`
      : 'Starting isolated workers';
  } else if (state.status === 'complete') {
    statusText.textContent = 'Run complete';
  } else if (state.status === 'cancelled') {
    statusText.textContent = 'Run cancelled. Partial results are not exported.';
  } else if (state.status === 'error') {
    statusText.textContent = state.error || 'The run could not start.';
  } else {
    statusText.textContent = state.workerSupport === 'failed'
      ? 'Worker probe failed. Mutants cannot run safely in this browser.'
      : 'Ready to run';
  }
  status.append(statusText);

  const meter = make('div', 'progress-track');
  meter.setAttribute('role', 'progressbar');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', String(state.progress.total || 1));
  meter.setAttribute('aria-valuenow', String(state.progress.completed || 0));
  const fill = make('span', 'progress-fill');
  const percent = state.progress.total ? Math.min(100, (state.progress.completed / state.progress.total) * 100) : 0;
  fill.style.width = `${percent}%`;
  meter.append(fill);
  status.append(meter);

  const worker = make('p', 'worker-note');
  if (state.workerSupport === 'ok') {
    worker.textContent = 'Worker probe passed. Each mutant executes in a fresh isolated worker.';
  } else if (state.workerSupport === 'failed') {
    worker.textContent = state.workerError || 'Worker execution is unavailable. Editing and inspection still work.';
  } else {
    worker.textContent = 'Worker probe is pending.';
  }
  status.append(worker);
  container.append(status);
}

export function renderSummary(container, state) {
  container.replaceChildren();
  if (!state.report) {
    const empty = make('p', 'empty-copy', 'Run the analysis to see killed, survived, timeout, and invalid mutants.');
    container.append(empty);
    return;
  }
  const report = state.report;
  const baselineFailed = report.baseline.passed !== true;
  const cards = [
    ['Mutation score', baselineFailed || report.mutationScore.value === null ? 'n/a' : `${report.mutationScore.value}%`],
    ['Killed', report.outcomes.killed],
    ['Survived', report.outcomes.survived],
    ['Timeout', report.outcomes.timeout],
    ['Invalid', report.outcomes.invalid],
    ['Line coverage', report.baseline.coverage ? `${report.baseline.coverage.percent}%` : 'not measured']
  ];
  const grid = make('div', 'metric-grid');
  for (const [label, value] of cards) {
    const card = make('div', 'metric');
    card.append(make('span', 'metric-label', label), make('strong', 'metric-value', String(value)));
    grid.append(card);
  }
  container.append(grid);

  const denominator = make('p', 'denominator-note');
  denominator.textContent = `Score denominator: ${report.mutationScore.numerator} killed / ${report.mutationScore.denominator} scored mutants. Invalid and timeout mutants are excluded.`;
  container.append(denominator);

  if (report.mutations.cappedOut > 0) {
    const capWarning = make('p', 'cap-warning');
    capWarning.textContent = `Mutant cap applied: ${report.mutations.cappedOut} mutants were omitted at the ${report.mutations.cap} mutant cap. The score covers only the ${report.mutations.included} executed mutants.`;
    container.append(capWarning);
  }

  if (!report.baseline.passed) {
    const warning = make('p', 'baseline-warning');
    warning.textContent = 'Baseline tests failed. Fix the failing baseline tests first; mutation score is unavailable.';
    container.append(warning);
  }
}

export function renderFilters(container, state, onFilter) {
  container.replaceChildren();
  if (!state.report) {
    return;
  }
  const counts = {
    all: state.report.rows.length,
    survived: state.report.outcomes.survived,
    killed: state.report.outcomes.killed,
    timeout: state.report.outcomes.timeout,
    invalid: state.report.outcomes.invalid
  };
  for (const filter of ['all', 'survived', 'killed', 'timeout', 'invalid']) {
    const button = make('button', 'filter-chip', `${filter} ${counts[filter]}`);
    button.type = 'button';
    button.dataset.filter = filter;
    button.dataset.focusKey = `filter:${filter}`;
    button.setAttribute('aria-pressed', state.filter === filter ? 'true' : 'false');
    button.addEventListener('click', () => onFilter(filter));
    container.append(button);
  }
}

export function renderResultsTable(container, state, callbacks) {
  container.replaceChildren();
  if (!state.report) {
    container.append(make('p', 'empty-copy', 'No report yet.'));
    return;
  }
  const rows = state.report.rows.filter((row) => state.filter === 'all' || row.outcome === state.filter);
  if (rows.length === 0) {
    container.append(make('p', 'empty-copy', 'No mutants match this filter.'));
    return;
  }

  const scroller = make('div', 'table-scroller');
  const table = make('table', 'results-table');
  const thead = make('thead');
  const headRow = make('tr');
  for (const heading of ['Mutant', 'Operator', 'Line', 'Outcome', 'Evidence', 'Time']) {
    headRow.append(make('th', null, heading));
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = make('tbody');
  for (const row of rows) {
    const tr = make('tr');
    tr.dataset.outcome = row.outcome;
    if (row.id === state.selectedMutantId) {
      tr.classList.add('selected');
    }
    const idCell = make('td');
    const select = make('button', 'mutant-link', row.id);
    select.type = 'button';
    select.dataset.focusKey = `mutant:${row.id}`;
    if (row.id === state.selectedMutantId) {
      select.setAttribute('aria-current', 'true');
    }
    select.addEventListener('click', () => callbacks.onSelectMutant(row.id));
    idCell.append(select);
    tr.append(
      idCell,
      make('td', null, row.operator),
      make('td', 'numeric', String(row.line)),
      make('td', null, row.outcome),
      make('td', null, outcomeText(row)),
      make('td', 'numeric', `${row.durationMs} ms`)
    );
    tbody.append(tr);
  }
  table.append(tbody);
  scroller.append(table);
  container.append(scroller);
}

function renderHint(container, hint) {
  container.append(make('h4', null, hint.title));
  container.append(make('p', 'hint-analysis', hint.analysis));
  const list = make('ol', 'hint-steps');
  for (const step of hint.steps) {
    list.append(make('li', null, step));
  }
  container.append(list);
  if (hint.example) {
    const exampleLabel = make('p', 'hint-example-label', 'Suggested test shape');
    const example = make('code', 'hint-example', hint.example.text);
    const note = make('p', 'hint-note', hint.example.note);
    container.append(exampleLabel, example, note);
  }
  container.append(make('p', 'hint-note', `Analysis confidence: ${hint.confidence}. This is deterministic static analysis tied to the surviving mutant, not an external AI answer.`));
}

export function renderMutantDetails(container, state, callbacks) {
  container.replaceChildren();
  if (!state.report || !state.selectedMutantId) {
    container.append(make('p', 'empty-copy', 'Select a mutant to inspect its exact diff.'));
    return;
  }
  const row = state.report.rows.find((item) => item.id === state.selectedMutantId);
  if (!row) {
    container.append(make('p', 'empty-copy', 'The selected mutant is outside the current filter. Select another row.'));
    return;
  }

  const heading = make('div', 'detail-heading');
  heading.append(make('h3', null, `${row.id} ${row.outcome}`), make('span', `outcome-pill ${row.outcome}`, row.outcome));
  container.append(heading);

  const facts = make('dl', 'fact-grid');
  const factsData = [
    ['Operator', row.operator],
    ['Line', row.line],
    ['Original', row.original],
    ['Replacement', row.replacement],
    ['Reason', row.reason],
    ['Equivalence hint', row.equivalenceHint.text]
  ];
  for (const [term, value] of factsData) {
    const item = make('div', 'fact');
    item.append(make('dt', null, term), make('dd', null, String(value)));
    facts.append(item);
  }
  container.append(facts);

  container.append(make('h4', null, 'Exact diff'));
  const diff = make('pre', 'diff-view', row.diff);
  container.append(diff);

  if (row.outcome === 'survived') {
    const hintButton = make('button', 'secondary-action', 'Generate killing test hint');
    hintButton.type = 'button';
    hintButton.dataset.focusKey = `hint:${row.id}`;
    hintButton.addEventListener('click', () => callbacks.onGenerateHint(row.id));
    container.append(hintButton);
    const hint = state.hints[row.id];
    if (hint) {
      const hintBox = make('div', 'hint-box');
      renderHint(hintBox, hint);
      container.append(hintBox);
    }
  }
}
