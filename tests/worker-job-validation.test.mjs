import test from 'node:test';
import assert from 'node:assert/strict';
import { executeTestSuite } from '../src/worker-entry.mjs';

const tests = [{ id: 'T001', name: 'returns one', functionName: 'f', args: [], operator: '==', expected: 1 }];

test('worker rejects an interpolated function name that is not a simple identifier before compilation', () => {
  // Without the check this name compiles into the returned object and calls the coverage hook.
  const result = executeTestSuite({
    jobId: 'bad-function-name',
    source: 'function f() { return 1; }',
    executableSource: 'function f() { return 1; }',
    tests,
    lineMap: [424242],
    functionNames: ['f, x: __ml_hit(424242)']
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.name, 'InvalidJob');
  assert.match(result.error.message, /simple identifiers/);
  assert.equal(result.coverage, undefined);
});

test('worker rejects names with spaces, braces and line terminators', () => {
  for (const name of ['f}; x', 'f, x: 1', 'a\u2028b', 'a b', '1a']) {
    const result = executeTestSuite({
      jobId: 'bad-name', source: 'function f() { return 1; }', executableSource: 'function f() { return 1; }',
      tests, functionNames: [name]
    });
    assert.equal(result.status, 'invalid', name);
  }
});

test('worker accepts Unicode helper names that the parser allows', () => {
  const source = 'function más(x) { return x * 2; } function doble(x) { return más(x); }';
  const result = executeTestSuite({
    jobId: 'unicode-names',
    source,
    executableSource: source,
    tests: [{ id: 'T001', name: 'doubles', functionName: 'doble', args: [2], operator: '==', expected: 4 }],
    functionNames: ['más', 'doble']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});

test('worker accepts the simple identifier shape produced by the validated workbench', () => {
  const result = executeTestSuite({
    jobId: 'good-function-name',
    source: 'function f() { return 1; }',
    executableSource: 'function f() { return 1; }',
    tests,
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});
