import test from 'node:test';
import assert from 'node:assert/strict';
import { compactDiff, diffLines } from '../src/diff.mjs';
import { parseSource } from '../src/parser.mjs';
import { applyInsertions, collectCoverageInsertions, instrumentSource } from '../src/instrumentation.mjs';
import { executeTestSuite } from '../src/worker-entry.mjs';

test('diffLines returns only context for identical input', () => {
  const diff = diffLines('a\nb', 'a\nb');
  assert.equal(diff.added, 0);
  assert.equal(diff.removed, 0);
  assert.equal(diff.hunks.length, 0);
});

test('diffLines detects one modified line', () => {
  const diff = diffLines('a\nb\nc', 'a\nx\nc');
  assert.equal(diff.removed, 1);
  assert.equal(diff.added, 1);
  assert.ok(diff.unified.includes('- b'));
  assert.ok(diff.unified.includes('+ x'));
});

test('diffLines detects an added line', () => {
  const diff = diffLines('a\nc', 'a\nb\nc');
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 0);
});

test('diffLines detects a removed line', () => {
  const diff = diffLines('a\nb\nc', 'a\nc');
  assert.equal(diff.added, 0);
  assert.equal(diff.removed, 1);
});

test('diffLines records before and after line numbers', () => {
  const diff = diffLines('a\nb\nc', 'a\nx\nc');
  const remove = diff.ops.find((op) => op.type === 'remove');
  const add = diff.ops.find((op) => op.type === 'add');
  assert.equal(remove.beforeLine, 2);
  assert.equal(add.afterLine, 2);
});

test('compactDiff includes context around the change', () => {
  const compact = compactDiff('one\ntwo\nthree\nfour', 'one\ntwo\nTHREE\nfour', 1);
  assert.match(compact, /two/);
  assert.match(compact, /- three/);
  assert.match(compact, /\+ THREE/);
});

test('collectCoverageInsertions includes function entry and statement lines', () => {
  const source = 'function f(a) {\n  if (a) {\n    return 1;\n  }\n  return 0;\n}\n';
  const parsed = parseSource(source);
  const insertions = collectCoverageInsertions(parsed.ast);
  const lines = [...new Set(insertions.map((insertion) => insertion.line))];
  assert.ok(lines.includes(1));
  assert.ok(lines.includes(2));
  assert.ok(lines.includes(3));
  assert.ok(lines.includes(5));
});

test('instrumentSource keeps source executable', () => {
  const source = 'function f(a) {\n  return a + 1;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  const result = executeTestSuite({
    jobId: 'coverage-test',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'adds', functionName: 'f', args: [1], operator: '==', expected: 2 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});

test('instrumentSource records full coverage for a single-path function', () => {
  const source = 'function f(a) {\n  const next = a + 1;\n  return next;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  const result = executeTestSuite({
    jobId: 'coverage-test',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'adds', functionName: 'f', args: [1], operator: '==', expected: 2 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  assert.equal(result.coverage.hitLines.length, result.coverage.totalLines);
});

test('instrumentSource records partial coverage honestly', () => {
  const source = 'function f(a) {\n  if (a) {\n    return 1;\n  }\n  return 0;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  const result = executeTestSuite({
    jobId: 'coverage-test',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'truthy', functionName: 'f', args: [true], operator: '==', expected: 1 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  assert.ok(result.coverage.hitLines.length < result.coverage.totalLines);
});

test('instrumentSource lineMap is sorted and unique', () => {
  const source = 'function f(a) {\n  if (a) {\n    return 1;\n  }\n  return 0;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  assert.deepEqual(instrumented.lineMap, [...new Set(instrumented.lineMap)].sort((a, b) => a - b));
});

test('applyInsertions inserts text in descending source order', () => {
  const output = applyInsertions('abcd', [
    { position: 1, text: 'X', line: 1, kind: 'statement' },
    { position: 3, text: 'Y', line: 1, kind: 'statement' }
  ]);
  assert.equal(output, 'aXbcYd');
});

test('coverage insertion output is deterministic', () => {
  const source = 'function f(a) {\n  return a;\n}\n';
  const parsed = parseSource(source);
  assert.equal(instrumentSource(source, parsed.ast).instrumentedSource, instrumentSource(source, parsed.ast).instrumentedSource);
});

test('deep object assertions pass for equivalent object output', () => {
  const result = executeTestSuite({
    jobId: 'deep',
    source: 'function f() { return { ok: true, list: [1, 2] }; }',
    tests: [{ id: 'T001', name: 'deep', functionName: 'f', args: [], operator: '~=', expected: { ok: true, list: [1, 2] } }],
    functionNames: ['f']
  });
  assert.equal(result.passed, true);
});

test('worker executor reports a failing assertion without throwing', () => {
  const result = executeTestSuite({
    jobId: 'fail',
    source: 'function f() { return 1; }',
    tests: [{ id: 'T001', name: 'fails', functionName: 'f', args: [], operator: '==', expected: 2 }],
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, false);
  assert.equal(result.firstFailure.name, 'fails');
});

test('worker executor reports compile errors as invalid', () => {
  const result = executeTestSuite({
    jobId: 'bad',
    source: 'function f( {',
    tests: [],
    functionNames: ['f']
  });
  assert.equal(result.status, 'invalid');
});

test('worker executor reports missing functions as test failures', () => {
  const result = executeTestSuite({
    jobId: 'missing',
    source: 'function f() { return 1; }',
    tests: [{ id: 'T001', name: 'missing', functionName: 'g', args: [], operator: '==', expected: 1 }],
    functionNames: ['f']
  });
  assert.equal(result.passed, false);
  assert.match(result.firstFailure.error.message, /not declared/);
});
