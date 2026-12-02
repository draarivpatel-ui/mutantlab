import { createStore } from './app-state.mjs';
import { staleAnalysisResetPatch } from './editor-invalidation.mjs';
import { presets, getPreset } from './samples.mjs';
import { parseSource } from './parser.mjs';
import { parseTestDsl } from './testdsl.mjs';
import { prepareWorkbench } from './workbench.mjs';
import { runMutationCampaign } from './runner.mjs';
import { spawnBrowserWorker, probeBrowserWorker } from './worker-host.mjs';
import { createReport, serializeReport, renderStandaloneHtmlReport } from './report.mjs';
import { generateKillingTestHint } from './suggestions.mjs';
import { renderPresetList, renderValidation, renderEditorStats, setEditorValues, setEditorBusy } from './ui/editor-view.mjs';
import { renderHeatmap } from './ui/heatmap-view.mjs';
import { renderRunStatus, renderSummary, renderFilters, renderResultsTable, renderMutantDetails } from './ui/results-view.mjs';
import { renderReportPanel } from './ui/report-view.mjs';

const RUN_TIMEOUT_MS = 150;
const RUN_CONCURRENCY = 2;

const elements = {
  presetList: document.querySelector('#preset-list'),
  sourceEditor: document.querySelector('#source-editor'),
  testEditor: document.querySelector('#test-editor'),
  sourceStats: document.querySelector('#source-stats'),
  testStats: document.querySelector('#test-stats'),
  validation: document.querySelector('#validation-errors'),
  runButton: document.querySelector('#run-button'),
  cancelButton: document.querySelector('#cancel-button'),
  runStatus: document.querySelector('#run-status'),
  summary: document.querySelector('#summary-panel'),
  heatmap: document.querySelector('#heatmap'),
  filters: document.querySelector('#result-filters'),
  results: document.querySelector('#results-table-panel'),
  details: document.querySelector('#mutant-details'),
  report: document.querySelector('#report-panel'),
  live: document.querySelector('#live-region')
};

const firstPreset = presets[0];
const store = createStore({
  presetId: firstPreset.id,
  sourceText: firstPreset.source,
  testText: firstPreset.tests,
  sourceError: null,
  testError: null,
  workbench: null,
  status: 'idle',
  error: null,
  workerSupport: 'unknown',
  workerError: null,
  progress: { completed: 0, total: 0 },
  report: null,
  mutantSet: null,
  selectedMutantId: null,
  hints: {},
  filter: 'all'
});

let activeAbortController = null;
let lastPresetRendered = null;

function announce(message) {
  elements.live.textContent = '';
  elements.live.textContent = message;
}

function validateEditors() {
  const sourceText = elements.sourceEditor.value;
  const testText = elements.testEditor.value;
  let sourceError = null;
  let testError = null;
  let workbench = null;

  try {
    parseSource(sourceText);
  } catch (error) {
    sourceError = error.message;
  }
  try {
    parseTestDsl(testText);
  } catch (error) {
    testError = error.message;
  }

  if (!sourceError && !testError) {
    try {
      workbench = prepareWorkbench(sourceText, testText);
    } catch (error) {
      testError = error.message;
    }
  }

  const priorState = store.getState();
  const resetPatch = staleAnalysisResetPatch(priorState, sourceText, testText);
  if (Object.keys(resetPatch).length > 0) {
    window.__MUTANTLAB_LAST_REPORT__ = null;
  }
  store.setState({
    ...resetPatch,
    sourceText,
    testText,
    sourceError,
    testError,
    workbench,
    status: priorState.status === 'running' ? 'running' : 'idle'
  });
  return workbench;
}

function renderPresets() {
  const state = store.getState();
  if (state.presetId === lastPresetRendered) {
    return;
  }
  lastPresetRendered = state.presetId;
  renderPresetList(elements.presetList, presets, state.presetId, loadPreset);
}

function loadPreset(id) {
  if (store.getState().status === 'running') {
    return;
  }
  const preset = getPreset(id);
  setEditorValues(elements.sourceEditor, elements.testEditor, preset.source, preset.tests);
  store.setState({
    presetId: preset.id,
    report: null,
    mutantSet: null,
    selectedMutantId: null,
    hints: {},
    filter: 'all',
    error: null
  });
  validateEditors();
  announce(`${preset.name} loaded`);
}

function selectMutant(id) {
  store.setState({ selectedMutantId: id });
  const row = store.getState().report?.rows.find((item) => item.id === id);
  if (row) {
    announce(`${id} selected, ${row.outcome}`);
  }
}

function generateHint(id) {
  const state = store.getState();
  const mutant = state.mutantSet?.mutants.find((item) => item.id === id);
  if (!mutant || !state.workbench) {
    return;
  }
  const hint = generateKillingTestHint(mutant, state.workbench.tests.cases);
  store.setState({
    hints: {
      ...state.hints,
      [id]: hint
    }
  });
  announce(`Killing test hint generated for ${id}`);
}

function downloadText(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const report = store.getState().report;
  if (!report) {
    return;
  }
  downloadText(`mutantlab-report-${report.reportHash.slice(0, 12)}.json`, `${serializeReport(report)}\n`, 'application/json');
}

function exportHtml() {
  const report = store.getState().report;
  if (!report) {
    return;
  }
  downloadText(`mutantlab-report-${report.reportHash.slice(0, 12)}.html`, renderStandaloneHtmlReport(report), 'text/html');
}

async function runAnalysis() {
  const stateBefore = store.getState();
  if (stateBefore.status === 'running') {
    return;
  }
  const workbench = validateEditors();
  if (!workbench) {
    announce('Fix source or test errors before running');
    return;
  }
  if (workbench.mutantSet.count === 0) {
    store.setState({ status: 'error', error: 'No mutation points were found in this source subset.' });
    return;
  }

  activeAbortController = new AbortController();
  const signal = activeAbortController.signal;
  window.__MUTANTLAB_LAST_REPORT__ = null;
  store.setState({
    status: 'running',
    error: null,
    report: null,
    mutantSet: workbench.mutantSet,
    selectedMutantId: null,
    hints: {},
    progress: { completed: 0, total: workbench.mutantSet.count + 1 }
  });
  announce('Mutation analysis started');

  try {
    const runResult = await runMutationCampaign({
      source: workbench.parsed.source,
      tests: workbench.tests.cases,
      functionNames: workbench.parsed.functionNames,
      mutants: workbench.mutantSet.mutants,
      spawnWorker: spawnBrowserWorker,
      timeoutMs: RUN_TIMEOUT_MS,
      concurrency: RUN_CONCURRENCY,
      signal,
      instrumentedSource: workbench.instrumentation.instrumentedSource,
      lineMap: workbench.instrumentation.lineMap,
      onProgress(event) {
        if (event.type === 'baseline-complete' || event.type === 'mutant-complete') {
          store.setState({
            progress: {
              completed: event.completedUnits,
              total: event.totalUnits
            }
          });
        }
      }
    });

    if (runResult.canceled) {
      store.setState({ status: 'cancelled', progress: { completed: 0, total: 0 }, report: null });
      announce('Mutation analysis cancelled');
      return;
    }
    if (!runResult.baselineUsable) {
      if (runResult.baseline.raw.status === 'completed' && runResult.baseline.passed !== true) {
        const message = 'Baseline tests failed. Fix the failing baseline tests first; mutation score is unavailable.';
        store.setState({
          status: 'error',
          error: message,
          report: null,
          progress: { completed: 0, total: 0 }
        });
        announce(message);
        return;
      }
      const error = runResult.baseline.raw.error;
      throw new Error(error ? `${error.name}: ${error.message}` : 'baseline worker could not execute');
    }

    const report = createReport({
      parsed: workbench.parsed,
      tests: workbench.tests,
      mutantSet: workbench.mutantSet,
      runResult,
      timeoutMs: RUN_TIMEOUT_MS,
      concurrency: RUN_CONCURRENCY
    });
    window.__MUTANTLAB_LAST_REPORT__ = report;
    const firstSurvivor = report.rows.find((row) => row.outcome === 'survived');
    const firstRow = firstSurvivor || report.rows[0] || null;
    store.setState({
      status: 'complete',
      report,
      selectedMutantId: firstRow ? firstRow.id : null,
      progress: { completed: report.rows.length + 1, total: report.rows.length + 1 }
    });
    announce(`Run complete. ${report.outcomes.survived} mutants survived.`);
  } catch (error) {
    store.setState({
      status: 'error',
      error: error.message,
      report: null,
      progress: { completed: 0, total: 0 }
    });
    announce('Mutation analysis failed');
  } finally {
    activeAbortController = null;
  }
}

function cancelRun() {
  if (activeAbortController) {
    activeAbortController.abort();
  }
}

function activeFocusKey() {
  const active = document.activeElement;
  return active && active.dataset ? active.dataset.focusKey || null : null;
}

function restoreFocusKey(focusKey) {
  if (!focusKey) {
    return;
  }
  for (const element of document.querySelectorAll('[data-focus-key]')) {
    if (element.dataset.focusKey === focusKey) {
      element.focus({ preventScroll: true });
      return;
    }
  }
}

function render() {
  const state = store.getState();
  const focusKey = activeFocusKey();
  renderPresets();
  renderValidation(elements.validation, state);
  renderEditorStats(elements.sourceStats, 'JavaScript source', state.sourceText);
  renderEditorStats(elements.testStats, 'test cases', state.testText);
  renderRunStatus(elements.runStatus, state);
  renderSummary(elements.summary, state);
  renderFilters(elements.filters, state, (filter) => store.setState({ filter }));
  renderResultsTable(elements.results, state, { onSelectMutant: selectMutant });
  renderMutantDetails(elements.details, state, { onGenerateHint: generateHint });
  renderHeatmap(elements.heatmap, {
    source: state.sourceText,
    report: state.report,
    selectedMutantId: state.selectedMutantId,
    onSelectMutant: selectMutant
  });
  renderReportPanel(elements.report, state, { onExportJson: exportJson, onExportHtml: exportHtml });

  elements.sourceEditor.setAttribute('aria-invalid', state.sourceError ? 'true' : 'false');
  elements.testEditor.setAttribute('aria-invalid', state.testError ? 'true' : 'false');

  const running = state.status === 'running';
  elements.runButton.disabled = running || state.workerSupport === 'failed';
  elements.cancelButton.hidden = !running;
  setEditorBusy(elements.sourceEditor, elements.testEditor, running);
  restoreFocusKey(focusKey);
}

async function probeWorkers() {
  try {
    const probe = await probeBrowserWorker();
    store.setState({
      workerSupport: probe.ok ? 'ok' : 'failed',
      workerError: probe.ok ? null : `Worker probe returned ${probe.result.status}. Mutants cannot run safely in this browser.`
    });
  } catch (error) {
    store.setState({
      workerSupport: 'failed',
      workerError: `Worker probe failed: ${error.message}. Mutants cannot run safely in this browser.`
    });
  }
}

function boot() {
  setEditorValues(elements.sourceEditor, elements.testEditor, firstPreset.source, firstPreset.tests);
  elements.sourceEditor.addEventListener('input', validateEditors);
  elements.testEditor.addEventListener('input', validateEditors);
  elements.runButton.addEventListener('click', runAnalysis);
  elements.cancelButton.addEventListener('click', cancelRun);
  store.subscribe(render);
  validateEditors();
  render();
  probeWorkers();
}

boot();
