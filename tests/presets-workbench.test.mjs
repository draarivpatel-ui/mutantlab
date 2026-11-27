import test from 'node:test';
import assert from 'node:assert/strict';
import { presets, getPreset } from '../src/samples.mjs';
import { prepareWorkbench, validateCrossReferences, WorkbenchError } from '../src/workbench.mjs';
import { executeTestSuite } from '../src/worker-entry.mjs';
import { parseSource } from '../src/parser.mjs';
import { parseTestDsl } from '../src/testdsl.mjs';

function prepared(preset) {
  return prepareWorkbench(preset.source, preset.tests);
}

test('four realistic preset suites are available', () => {
  assert.equal(presets.length, 4);
  assert.deepEqual(presets.map((preset) => preset.id), [
    'auth-rbac-guard',
    'checkout-rounding',
    'rate-limiter',
    'path-security'
  ]);
});

test('getPreset falls back to the first preset for an unknown id', () => {
  assert.equal(getPreset('missing').id, presets[0].id);
});

for (const preset of presets) {
  test(`${preset.id} parses as valid workbench source and tests`, () => {
    const workbench = prepared(preset);
    assert.ok(workbench.parsed.functionNames.length > 0);
    assert.ok(workbench.tests.count > 0);
  });

  test(`${preset.id} baseline passes every test`, () => {
    const workbench = prepared(preset);
    const result = executeTestSuite({
      jobId: preset.id,
      source: preset.source,
      executableSource: preset.source,
      tests: workbench.tests.cases,
      functionNames: workbench.parsed.functionNames
    });
    assert.equal(result.status, 'completed');
    assert.equal(result.passed, true);
  });

  test(`${preset.id} reaches 100 percent measured line coverage`, () => {
    const workbench = prepared(preset);
    const result = executeTestSuite({
      jobId: preset.id,
      source: preset.source,
      executableSource: workbench.instrumentation.instrumentedSource,
      tests: workbench.tests.cases,
      functionNames: workbench.parsed.functionNames,
      lineMap: workbench.instrumentation.lineMap
    });
    assert.equal(result.coverage.hitLines.length, result.coverage.totalLines);
  });

  test(`${preset.id} still has surviving mutants despite full line coverage`, () => {
    const workbench = prepared(preset);
    const survivors = [];
    for (const mutant of workbench.mutantSet.mutants) {
      const result = executeTestSuite({
        jobId: mutant.id,
        source: mutant.mutatedSource,
        executableSource: mutant.mutatedSource,
        tests: workbench.tests.cases,
        functionNames: workbench.parsed.functionNames
      });
      if (result.status === 'completed' && result.passed) {
        survivors.push(mutant);
      }
    }
    assert.ok(survivors.length >= 2, `${preset.id} survivor count ${survivors.length}`);
  });

  test(`${preset.id} produces mutants from multiple operator families`, () => {
    const workbench = prepared(preset);
    const operators = new Set(workbench.mutantSet.mutants.map((mutant) => mutant.operator));
    assert.ok(operators.size >= 4, `${preset.id} only had ${operators.size}`);
  });
}

test('validateCrossReferences accepts matching source and DSL functions', () => {
  const parsed = parseSource('function f(a) { return a; }');
  const tests = parseTestDsl('function f(a)\ncase "x": f(1) == 1\n');
  assert.deepEqual(validateCrossReferences(parsed, tests), []);
});

test('validateCrossReferences rejects a DSL signature missing from source', () => {
  const parsed = parseSource('function f(a) { return a; }');
  const tests = parseTestDsl('function g(a)\ncase "x": g(1) == 1\n');
  assert.deepEqual(validateCrossReferences(parsed, tests), ['test signature "g" does not exist in the source', 'case "x" calls "g", which is not a top-level source function']);
});

test('validateCrossReferences rejects a case without a DSL signature', () => {
  const parsed = parseSource('function f(a) { return a; }');
  const tests = parseTestDsl('function f(a)\ncase "x": f(1) == 1\n');
  tests.cases[0].functionName = 'other';
  assert.ok(validateCrossReferences(parsed, tests).some((message) => message.includes('without a matching DSL function signature')));
});

test('prepareWorkbench throws a WorkbenchError for cross-reference failure', () => {
  assert.throws(() => prepareWorkbench('function f(a) { return a; }', 'function g(a)\ncase "x": g(1) == 1\n'), WorkbenchError);
});

test('prepareWorkbench returns instrumentation and mutant metadata', () => {
  const workbench = prepareWorkbench('function f(a) { return a + 1; }', 'function f(a)\ncase "x": f(1) == 2\n');
  assert.ok(workbench.instrumentation.lineMap.length > 0);
  assert.ok(workbench.mutantSet.count > 0);
});

test('prepareWorkbench warns when a cap omits mutants', () => {
  const workbench = prepareWorkbench('function f(a) { if (a < 10) { return a + 1; } return 0; }', 'function f(a)\ncase "x": f(1) == 2\n', { mutantCap: 1 });
  assert.ok(workbench.warnings.some((warning) => warning.includes('mutant cap')));
});

test('preset source and tests contain no personal paths or private emails', () => {
  const all = presets.map((preset) => `${preset.source}\n${preset.tests}`).join('\n');
  const localPrefix = '/' + 'Users/';
  assert.equal(all.includes(localPrefix), false);
  assert.equal(all.includes('@'), false);
});

test('preset inputs are deterministic across repeated preparation', () => {
  for (const preset of presets) {
    const first = prepared(preset);
    const second = prepared(preset);
    assert.equal(first.parsed.hash, second.parsed.hash);
    assert.equal(first.tests.hash, second.tests.hash);
    assert.deepEqual(first.mutantSet.mutants.map((mutant) => mutant.normalizedHash), second.mutantSet.mutants.map((mutant) => mutant.normalizedHash));
  }
});
