const OUTCOME_PRIORITY = {
  survived: 5,
  timeout: 4,
  invalid: 3,
  cancelled: 2,
  killed: 1
};

function lineResults(report) {
  const byLine = new Map();
  if (!report) {
    return byLine;
  }
  for (const row of report.rows) {
    if (!byLine.has(row.line)) {
      byLine.set(row.line, []);
    }
    byLine.get(row.line).push(row);
  }
  return byLine;
}

function strongest(rows) {
  return [...rows].sort((a, b) => (OUTCOME_PRIORITY[b.outcome] || 0) - (OUTCOME_PRIORITY[a.outcome] || 0))[0];
}

export function renderHeatmap(container, { source, report, selectedMutantId, onSelectMutant }) {
  container.replaceChildren();
  if (!source.trim()) {
    const empty = document.createElement('p');
    empty.className = 'empty-copy';
    empty.textContent = 'Load or paste source to see mutation locations.';
    container.append(empty);
    return;
  }

  const resultsByLine = lineResults(report);
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const list = document.createElement('div');
  list.className = 'heat-lines';

  lines.forEach((text, index) => {
    const lineNumber = index + 1;
    const rows = resultsByLine.get(lineNumber) || [];
    const wrapper = document.createElement(rows.length ? 'button' : 'div');
    wrapper.className = 'heat-line';
    if (rows.length) {
      const best = strongest(rows);
      wrapper.type = 'button';
      wrapper.dataset.outcome = best.outcome;
      wrapper.dataset.line = String(lineNumber);
      wrapper.dataset.focusKey = `heat:${lineNumber}`;
      wrapper.setAttribute('aria-label', `line ${lineNumber}, ${rows.length} mutant${rows.length === 1 ? '' : 's'}, strongest outcome ${best.outcome}`);
      if (rows.some((row) => row.id === selectedMutantId)) {
        wrapper.classList.add('selected');
        wrapper.setAttribute('aria-current', 'true');
      }
      wrapper.addEventListener('click', () => onSelectMutant(best.id));
    } else {
      wrapper.setAttribute('aria-hidden', 'true');
    }

    const number = document.createElement('span');
    number.className = 'heat-number';
    number.textContent = String(lineNumber).padStart(2, ' ');
    const code = document.createElement('code');
    code.textContent = text.length ? text : ' ';
    wrapper.append(number, code);

    if (rows.length > 1) {
      const count = document.createElement('span');
      count.className = 'heat-count';
      count.textContent = String(rows.length);
      wrapper.append(count);
    }
    list.append(wrapper);
  });

  container.append(list);
}
