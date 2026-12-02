import test from 'node:test';
import assert from 'node:assert/strict';
import { editorInputsChanged, staleAnalysisResetPatch } from '../src/editor-invalidation.mjs';

function completedState() {
  return {
    sourceText: 'function f() { return 1; }',
    testText: 'function f()\ncase "one": f() == 1\n',
    status: 'complete',
    report: { reportHash: 'x'.repeat(64) },
    mutantSet: { count: 1 },
    selectedMutantId: 'M001',
    hints: { M001: { title: 'hint' } },
    filter: 'survived',
    error: null,
    progress: { completed: 2, total: 2 }
  };
}

test('editor input comparison detects source and test changes', () => {
  const state = completedState();
  assert.equal(editorInputsChanged(state, state.sourceText, state.testText), false);
  assert.equal(editorInputsChanged(state, `${state.sourceText}\n`, state.testText), true);
  assert.equal(editorInputsChanged(state, state.sourceText, `${state.testText}\n`), true);
});

test('a changed editor clears every completed analysis artifact', () => {
  const state = completedState();
  const patch = staleAnalysisResetPatch(state, `${state.sourceText}\n`, state.testText);
  assert.equal(patch.report, null);
  assert.equal(patch.mutantSet, null);
  assert.equal(patch.selectedMutantId, null);
  assert.deepEqual(patch.hints, {});
  assert.equal(patch.filter, 'all');
  assert.deepEqual(patch.progress, { completed: 0, total: 0 });
});

test('unchanged editor input keeps the completed report', () => {
  const state = completedState();
  assert.deepEqual(staleAnalysisResetPatch(state, state.sourceText, state.testText), {});
});

test('a running analysis is not reset by a programmatic input event', () => {
  const state = { ...completedState(), status: 'running' };
  assert.deepEqual(staleAnalysisResetPatch(state, 'function f() { return 2; }', state.testText), {});
});
