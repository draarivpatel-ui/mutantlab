import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMutantRun, countOutcomes, equivalenceHintFor } from '../src/classifier.mjs';
import { generateKillingTestHint } from '../src/suggestions.mjs';

function mutant(kind = 'boundary') {
  return {
    id: 'M001',
    operator: `${kind}-operator`,
    line: 4,
    mutatedSource: 'function f(a) { return a <= 10; }',
    metadata: {
      mutationKind: kind,
      expression: 'a < 10',
      operator: '<',
      mutatedOperator: '<=',
      left: 'a',
      right: '10',
      numeric: { side: 'right', value: 10 },
      function: { name: 'f', params: ['a'], line: 1 }
    }
  };
}

test('classifier marks all-pass worker output as survived', () => {
  const result = classifyMutantRun(mutant(), { status: 'completed', passed: true, tests: [], durationMs: 2 });
  assert.equal(result.outcome, 'survived');
});

test('classifier marks failing worker output as killed', () => {
  const result = classifyMutantRun(mutant(), {
    status: 'completed',
    passed: false,
    firstFailure: { name: 'boundary case' },
    durationMs: 2
  });
  assert.equal(result.outcome, 'killed');
  assert.equal(result.firstFailure.name, 'boundary case');
});

test('classifier marks timeout output as timeout rather than killed', () => {
  const result = classifyMutantRun(mutant(), { status: 'timeout', timeoutMs: 150, durationMs: 150 });
  assert.equal(result.outcome, 'timeout');
  assert.match(result.reason, /150/);
});

test('classifier marks compile failure output as invalid', () => {
  const result = classifyMutantRun(mutant(), {
    status: 'invalid',
    error: { name: 'SyntaxError', message: 'broken' },
    durationMs: 1
  });
  assert.equal(result.outcome, 'invalid');
  assert.match(result.reason, /SyntaxError/);
});

test('classifier marks missing output as invalid', () => {
  assert.equal(classifyMutantRun(mutant(), null).outcome, 'invalid');
});

test('classifier preserves cancellation as cancellation', () => {
  assert.equal(classifyMutantRun(mutant(), { status: 'cancelled', durationMs: 1 }).outcome, 'cancelled');
});

test('countOutcomes counts every supported outcome', () => {
  const counts = countOutcomes([
    { outcome: 'killed' },
    { outcome: 'killed' },
    { outcome: 'survived' },
    { outcome: 'timeout' },
    { outcome: 'invalid' },
    { outcome: 'cancelled' }
  ]);
  assert.deepEqual(counts, { killed: 2, survived: 1, timeout: 1, invalid: 1, cancelled: 1 });
});

test('boundary survivor equivalence hint is unlikely', () => {
  const hint = equivalenceHintFor(mutant('boundary'), 'survived');
  assert.equal(hint.level, 'unlikely');
});

test('argument survivor equivalence hint is possible', () => {
  const hint = equivalenceHintFor(mutant('arguments'), 'survived');
  assert.equal(hint.level, 'possible');
});

test('killed mutants do not receive equivalence assessment', () => {
  assert.equal(equivalenceHintFor(mutant(), 'killed').level, 'not-applicable');
});

test('boundary hint names the exact equality requirement', () => {
  const hint = generateKillingTestHint(mutant(), [
    { id: 'T001', name: 'inside', functionName: 'f', args: [9], operator: '==', expected: true }
  ]);
  assert.equal(hint.title, 'Test the exact comparison boundary');
  assert.match(hint.analysis, /exactly equal/);
});

test('boundary hint builds a concrete argument vector when it can map the parameter', () => {
  const hint = generateKillingTestHint(mutant(), [
    { id: 'T001', name: 'inside', functionName: 'f', args: [9], operator: '==', expected: true }
  ]);
  assert.match(hint.example.text, /f\(10\)/);
});

test('boundary hint is honest that the expected placeholder must be filled from the specification', () => {
  const hint = generateKillingTestHint(mutant(), [
    { id: 'T001', name: 'inside', functionName: 'f', args: [9], operator: '==', expected: true }
  ]);
  assert.equal(hint.example.runnableShape, false);
  assert.match(hint.example.note, /correct original output/);
});

test('arithmetic hint asks for asymmetric nonzero inputs', () => {
  const hint = generateKillingTestHint(mutant('arithmetic'), []);
  assert.match(hint.title, /asymmetric nonzero/i);
});

test('boolean hint asks for both truth values', () => {
  const hint = generateKillingTestHint(mutant('boolean'), []);
  assert.match(hint.analysis, /true|false/);
});

test('literal hint names the changed values', () => {
  const m = mutant('literal');
  m.metadata.value = 100;
  m.metadata.mutatedValue = 99;
  const hint = generateKillingTestHint(m, []);
  assert.match(hint.analysis, /100/);
  assert.match(hint.analysis, /99/);
});

test('return hint asks for exact returned shape', () => {
  const hint = generateKillingTestHint(mutant('return'), []);
  assert.match(hint.title, /exact returned shape/i);
});

test('condition hint asks for a branch decision pair', () => {
  const hint = generateKillingTestHint(mutant('condition'), []);
  assert.match(hint.title, /branch decision/i);
});

test('argument hint asks for asymmetric argument values', () => {
  const hint = generateKillingTestHint(mutant('arguments'), []);
  assert.match(hint.title, /asymmetric argument/i);
});

test('unknown hint falls back to direct oracle guidance', () => {
  const m = mutant('unknown');
  m.metadata.mutationKind = 'mystery';
  const hint = generateKillingTestHint(m, []);
  assert.match(hint.title, /direct oracle/i);
});

test('every hint is labeled deterministic', () => {
  for (const kind of ['boundary', 'arithmetic', 'boolean', 'literal', 'return', 'condition', 'arguments']) {
    assert.equal(generateKillingTestHint(mutant(kind), []).deterministic, true);
  }
});
