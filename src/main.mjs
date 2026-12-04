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
const JUDGE_PRESET_ID = 'auth-rbac-guard';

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
  live: document.querySelector('#live-region'),
  judgeButton: document.querySelector('#judge-demo-button'),
  judgeStatus: document.querySelector('#judge-demo-status'),
  judgeScore: document.querySelector('#judge-score'),
  judgeSurvivors: document.querySelector('#judge-survivors'),
  judgeCoverage: document.querySelector('#judge-coverage'),
  judgeFirstSurvivor: document.querySelector('#judge-first-survivor'),
  judgeVerdict: document.querySelector('#judge-verdict')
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
  filter: 'all',
  judgeDemo: { requested: false, presetId: null }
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

function runJudgeDemo() {
  const state = store.getState();
  if (state.status === 'running' || state.workerSupport === 'failed') {
    return;
  }
  loadPreset(JUDGE_PRESET_ID);
  store.setState({
    judgeDemo: { requested: true, presetId: JUDGE_PRESET_ID }
  });
  announce('Judge demo started. Running the Auth and RBAC guard mutation showcase.');
  runAnalysis();
}

function renderJudgeDemo(state) {
  const requested = state.judgeDemo.requested && state.judgeDemo.presetId === JUDGE_PRESET_ID;
  elements.judgeButton.disabled = state.status === 'running' || state.workerSupport === 'failed';
  if (!requested) {
    elements.judgeStatus.textContent = 'Demo not run yet.';
    elements.judgeScore.textContent = 'waiting';
    elements.judgeSurvivors.textContent = 'waiting';
    elements.judgeCoverage.textContent = 'waiting';
    elements.judgeFirstSurvivor.textContent = 'waiting';
    elements.judgeVerdict.textContent = 'Verdict: waiting for a real worker run.';
    elements.judgeVerdict.className = 'judge-verdict';
    return;
  }

  if (state.status === 'running') {
    elements.judgeStatus.textContent = `Running real mutant workers: ${state.progress.completed} of ${state.progress.total || 'unknown'} units complete.`;
    elements.judgeScore.textContent = 'computing';
    elements.judgeSurvivors.textContent = 'computing';
    elements.judgeCoverage.textContent = 'computing';
    elements.judgeFirstSurvivor.textContent = 'computing';
    elements.judgeVerdict.textContent = 'Verdict: mutation engine is running; no result is shown until workers finish.';
    elements.judgeVerdict.className = 'judge-verdict';
    return;
  }

  if (state.status === 'cancelled') {
    elements.judgeStatus.textContent = 'Demo cancelled before completion.';
    elements.judgeVerdict.textContent = 'Verdict: cancelled partial runs are not proof.';
    elements.judgeVerdict.className = 'judge-verdict failed';
    return;
  }

  if (state.status === 'error') {
    elements.judgeStatus.textContent = state.error || 'Demo run failed.';
    elements.judgeVerdict.textContent = 'Verdict: engine error; no mutation proof is available.';
    elements.judgeVerdict.className = 'judge-verdict failed';
    return;
  }

  const report = state.report;
  if (!report || state.status !== 'complete' || state.presetId !== JUDGE_PRESET_ID) {
    const preparing = state.status === 'idle' && !report;
    elements.judgeStatus.textContent = preparing ? 'Demo input loaded. Starting the real worker run.' : 'Demo input changed before a completed proof was available.';
    elements.judgeVerdict.textContent = preparing ? 'Verdict: waiting for worker output.' : 'Verdict: stale or incomplete output is not proof.';
    elements.judgeVerdict.className = `judge-verdict${preparing ? '' : ' failed'}`;
    return;
  }

  const coverage = report.baseline.coverage;
  const coverageText = coverage ? `${coverage.percent}% (${coverage.hitCount}/${coverage.totalLines} lines)` : 'not measured';
  const scoreText = report.mutationScore.value === null
    ? `n/a (${report.mutationScore.numerator}/${report.mutationScore.denominator})`
    : `${report.mutationScore.value}% (${report.mutationScore.numerator}/${report.mutationScore.denominator})`;
  const firstSurvivor = report.rows.find((row) => row.outcome === 'survived');
  const survivors = report.outcomes.survived;
  const gapConfirmed = coverage && coverage.percent === 100 && survivors > 0;

  elements.judgeStatus.textContent = `Real worker run complete: ${report.outcomes.killed} killed, ${survivors} survived, ${report.outcomes.timeout} timeout, ${report.outcomes.invalid} invalid.`;
  elements.judgeScore.textContent = scoreText;
  elements.judgeSurvivors.textContent = `${survivors} of ${report.rows.length} mutants`;
  elements.judgeCoverage.textContent = coverageText;
  elements.judgeFirstSurvivor.textContent = firstSurvivor ? `${firstSurvivor.id}, ${firstSurvivor.operator}, line ${firstSurvivor.line}` : 'none survived';
  elements.judgeVerdict.textContent = gapConfirmed
    ? `Verdict: COVERAGE GAP CONFIRMED. 100% line coverage still leaves ${survivors} surviving mutants.`
    : `Verdict: run complete with mutation score ${scoreText}; inspect survivors before trusting the suite.`;
  elements.judgeVerdict.className = `judge-verdict${gapConfirmed ? ' confirmed' : ''}`;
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
  renderJudgeDemo(state);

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
  elements.judgeButton.addEventListener('click', runJudgeDemo);
  elements.cancelButton.addEventListener('click', cancelRun);
  store.subscribe(render);
  validateEditors();
  render();
  probeWorkers();
}

boot();
