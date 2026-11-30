import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource } from '../src/parser.mjs';
import { parseTestDsl } from '../src/testdsl.mjs';
import { argumentsOperator } from '../src/mutations/arguments.mjs';
import { executeTestSuite } from '../src/worker-entry.mjs';
import { runWorkerJob } from '../src/runner.mjs';
import { prepareWorkbench } from '../src/workbench.mjs';
import { createReport } from '../src/report.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const simpleTests = [{ id: 'T001', name: 'passes', functionName: 'f', args: [], operator: '!=', expected: null }];

test('parser rejects time, garbage-collection, timing-observer, and host-global capabilities', () => {
  for (const identifier of ['Temporal', 'WeakRef', 'FinalizationRegistry', 'PerformanceObserver', 'global', 'Buffer']) {
    assert.throws(
      () => parseSource(`function x() { return ${identifier}; }`),
      new RegExp(identifier, 'i'),
      identifier
    );
  }
});

test('runtime lockdown removes newly blocked host capabilities after constructor escape', async () => {
  const source = `function f() {
    const Escape = ({}).constructor.constructor;
    const world = Escape('return globalThis')();
    return world.Temporal === undefined &&
      world.WeakRef === undefined &&
      world.FinalizationRegistry === undefined &&
      world.PerformanceObserver === undefined &&
      world.global === undefined &&
      world.Buffer === undefined ? 1 : 0;
  }`;
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'round5-lockdown',
    source,
    executableSource: source,
    tests: [{ id: 'T001', name: 'lockdown holds', functionName: 'f', args: [], operator: '==', expected: 1 }],
    functionNames: ['f']
  }, { timeoutMs: 400 });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});

test('argument order trap skips an identical pair and reaches a later useful pair', () => {
  const source = 'function f(a, b, c) { return a; }\nfunction g() { return f(x, x, y); }';
  const parsed = parseSource(source);
  const candidates = argumentsOperator.createMutations(parsed.ast, source, parsed.tokens);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].original, 'x, y');
  assert.equal(candidates[0].replacement, 'y, x');
});

test('DSL rejects bigint literals instead of hashing them as strings', () => {
  assert.throws(
    () => parseTestDsl('function f()\ncase "bigint": f() == 1n\n'),
    /bigint/i
  );
});

test('DSL rejects duplicate function signatures instead of discarding one', () => {
  assert.throws(
    () => parseTestDsl('function f(a)\nfunction f(a, b)\ncase "x": f(1, 2) == 3\n'),
    /duplicate function signature/i
  );
});

test('test hashes distinguish null, infinity, positive zero, and negative zero', () => {
  const hashes = [
    parseTestDsl('function f()\ncase "x": f() == null\n').hash,
    parseTestDsl('function f()\ncase "x": f() == 1e999\n').hash,
    parseTestDsl('function f()\ncase "x": f() ~= 0\n').hash,
    parseTestDsl('function f()\ncase "x": f() ~= -0\n').hash
  ];
  assert.equal(new Set(hashes).size, hashes.length);
});

function reportWithActual(actual) {
  const source = 'function f() { return { durationMs: 1 }; }';
  const testsText = 'function f()\ncase "shape": f() ~= {"durationMs":0}\n';
  const workbench = prepareWorkbench(source, testsText);
  const mutant = workbench.mutantSet.mutants[0];
  return createReport({
    parsed: workbench.parsed,
    tests: workbench.tests,
    mutantSet: workbench.mutantSet,
    runResult: {
      baseline: { passed: true, coverage: null, raw: { status: 'completed', durationMs: 1, firstFailure: null } },
      results: [{
        mutant,
        outcome: 'killed',
        reason: 'test',
        firstFailure: { id: 'T001', name: 'shape', functionName: 'f', expected: { durationMs: 0 }, actual, error: null },
        durationMs: 1,
        equivalenceHint: { level: 'unknown', text: 'hint' }
      }],
      counts: { killed: 1, survived: 0, timeout: 0, invalid: 0, cancelled: 0 },
      canceled: false,
      baselineUsable: true
    },
    timeoutMs: 150,
    concurrency: 2
  });
}

test('report hash covers user data keys that merely share timing field names', () => {
  const first = reportWithActual({ durationMs: 1 });
  const second = reportWithActual({ durationMs: 999 });
  assert.notEqual(first.reportHash, second.reportHash);
});

test('worker serialization survives throwing getters without changing a passing outcome', () => {
  const source = 'function f() { return { get x() { throw new Error("boom"); } }; }';
  const result = executeTestSuite({
    jobId: 'throwing-getter',
    source,
    executableSource: source,
    tests: simpleTests,
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  assert.equal(result.tests[0].actual.x.type, 'unreadable');
  assert.equal(result.tests[0].actual.x.error.message, 'boom');
});

test('worker error serialization survives hostile thrown objects', () => {
  const source = 'function f() { throw { get message() { throw new Error("nested"); } }; }';
  const result = executeTestSuite({
    jobId: 'hostile-error',
    source,
    executableSource: source,
    tests: simpleTests,
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, false);
  assert.equal(result.tests[0].error.name, 'Error');
  assert.equal(result.tests[0].error.message, 'unreadable error');
});

test('worker serialization bounds large strings arrays and objects', () => {
  const source = `function f() {
    const wide = {};
    for (let index = 0; index < 60; index += 1) { wide["k" + index] = index; }
    return { text: "x".repeat(600), list: new Array(60).fill(0), wide };
  }`;
  const result = executeTestSuite({
    jobId: 'serialization-caps',
    source,
    executableSource: source,
    tests: simpleTests,
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  const actual = result.tests[0].actual;
  assert.equal(actual.text.type, 'string');
  assert.equal(actual.text.truncated, true);
  assert.equal(actual.text.length, 600);
  assert.equal(actual.list.type, 'array');
  assert.equal(actual.list.items.length, 50);
  assert.equal(actual.wide.type, 'object');
  assert.equal(Object.keys(actual.wide.values).length, 50);
});
