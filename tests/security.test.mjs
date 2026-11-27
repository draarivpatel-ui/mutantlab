import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource } from '../src/parser.mjs';
import { createReport, renderStandaloneHtmlReport } from '../src/report.mjs';
import { prepareWorkbench } from '../src/workbench.mjs';

test('parser rejects constructor-chain escape through dot access', () => {
  assert.throws(
    () => parseSource('function x() { return ({}).constructor.constructor("return globalThis")(); }'),
    /constructor|prototype/i
  );
});

test('parser rejects constructor-chain escape through string access', () => {
  assert.throws(
    () => parseSource('function x() { return ({})["constructor"]["constructor"]("return globalThis")(); }'),
    /constructor|prototype/i
  );
});

test('parser rejects dynamic computed member access in the executable subset', () => {
  assert.throws(
    () => parseSource('function x(obj, key) { return obj[key]; }'),
    /computed member access/i
  );
});

test('parser allows array indexes and fixed safe string keys', () => {
  const parsed = parseSource('function x(items, obj) { return items[0] + obj["safe"]; }');
  assert.deepEqual(parsed.functionNames, ['x']);
});

test('parser rejects reflection and object-introspection globals', () => {
  for (const [name, source] of Object.entries({
    object: 'function x() { return Object.getPrototypeOf([]); }',
    reflect: 'function x() { return Reflect.get([], "constructor"); }',
    proxy: 'function x() { return new Proxy({}, {}); }'
  })) {
    assert.throws(() => parseSource(source), new RegExp(name, 'i'), name);
  }
});

test('parser rejects worker control and messaging capabilities', () => {
  for (const identifier of ['postMessage', 'close', 'Worker', 'BroadcastChannel', 'MessageChannel']) {
    assert.throws(
      () => parseSource(`function x() { return ${identifier}; }`),
      new RegExp(identifier, 'i'),
      identifier
    );
  }
});

test('parser rejects nondeterministic and low-level execution capabilities', () => {
  for (const identifier of ['crypto', 'WebAssembly', 'Atomics', 'SharedArrayBuffer']) {
    assert.throws(
      () => parseSource(`function x() { return ${identifier}; }`),
      new RegExp(identifier, 'i'),
      identifier
    );
  }
});

test('parser rejects locale-sensitive APIs that undermine deterministic reports', () => {
  assert.throws(
    () => parseSource('function x(values) { return values[0].localeCompare(values[1]); }'),
    /localeCompare|deterministic/i
  );
  assert.throws(
    () => parseSource('function x() { return Intl.DateTimeFormat("en"); }'),
    /Intl|deterministic/i
  );
});

test('parser rejects Math.random through fixed string access', () => {
  assert.throws(
    () => parseSource('function x() { return Math["random"](); }'),
    /Math\.random/i
  );
});

test('parser rejects prototype access through destructuring', () => {
  assert.throws(
    () => parseSource('function x(value) { const { constructor } = value; return constructor; }'),
    /constructor/i
  );
});

test('parser rejects direct worker global access', () => {
  for (const identifier of ['self', 'globalThis', 'location']) {
    assert.throws(
      () => parseSource(`function x() { return ${identifier}; }`),
      new RegExp(identifier, 'i'),
      identifier
    );
  }
});

test('standalone HTML report carries a restrictive content security policy', () => {
  const source = 'function f() { return 1; }\n';
  const testsText = 'function f()\ncase "one": f() == 1\n';
  const workbench = prepareWorkbench(source, testsText);
  const mutant = workbench.mutantSet.mutants[0];
  const report = createReport({
    parsed: workbench.parsed,
    tests: workbench.tests,
    mutantSet: workbench.mutantSet,
    runResult: {
      baseline: { passed: true, coverage: null, raw: { status: 'completed', durationMs: 1, firstFailure: null } },
      results: [{ mutant, outcome: 'survived', reason: 'test', firstFailure: null, durationMs: 1, equivalenceHint: { level: 'unknown', text: 'hint' } }],
      counts: { killed: 0, survived: 1, timeout: 0, invalid: 0, cancelled: 0 }
    },
    timeoutMs: 150,
    concurrency: 2
  });
  const html = renderStandaloneHtmlReport(report);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'none'/);
});
