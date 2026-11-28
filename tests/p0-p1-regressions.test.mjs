import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSource } from '../src/parser.mjs';
import { generateMutants } from '../src/mutator.mjs';
import { diffLines } from '../src/diff.mjs';
import { instrumentSource } from '../src/instrumentation.mjs';
import { executeTestSuite } from '../src/worker-entry.mjs';
import { runMutationCampaign, runWorkerJob } from '../src/runner.mjs';
import { mutationScore } from '../src/report.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const simpleTests = [{ id: 'T001', name: 'returns one', functionName: 'f', args: [], operator: '==', expected: 1 }];
const functionNames = ['f'];

const eventForgeSource = `function f() {
  if (typeof onmessage === 'function') {
    for (let index = 1; index <= 100; index += 1) {
      const id = 'M' + String(1000 + index).slice(1);
      onmessage({ data: {
        jobId: id,
        source: 'function f() { return 1; }',
        executableSource: 'function f() { return 1; }',
        tests: [{ id: 'T001', name: 'passes', functionName: 'f', args: [], operator: '==', expected: 1 }],
        functionNames: ['f']
      } });
    }
  }
  return 0;
}`;

function spawnWireWorker(script) {
  return function spawn() {
    let messageHandler = () => {};
    let errorHandler = () => {};
    const worker = {
      terminated: false,
      postMessage(job) {
        setTimeout(() => {
          if (!worker.terminated) {
            script(job, (message) => messageHandler(message), (error) => errorHandler(error));
          }
        }, 0);
      },
      terminate() {
        worker.terminated = true;
      },
      onMessage(callback) {
        messageHandler = callback;
      },
      onError(callback) {
        errorHandler = callback;
      }
    };
    setTimeout(() => messageHandler({ type: 'mutantlab-worker-ready' }), 0);
    return worker;
  };
}

test('parser rejects the complete worker event and messaging surface', () => {
  const identifiers = [
    'onmessage',
    'onmessageerror',
    'addEventListener',
    'removeEventListener',
    'dispatchEvent',
    'MessageEvent',
    'EventTarget',
    'Event',
    'CustomEvent',
    'ErrorEvent',
    'BroadcastChannel',
    'onerror',
    'onunhandledrejection',
    'onrejectionhandled'
  ];
  for (const identifier of identifiers) {
    assert.throws(
      () => parseSource(`function x() { return ${identifier}; }`),
      new RegExp(identifier, 'i'),
      identifier
    );
  }
});

test('parser statically rejects the exact fake-job onmessage exploit', () => {
  assert.throws(() => parseSource(eventForgeSource), /onmessage/i);
});

test('runtime execution of the exact fake-job exploit cannot forge a pass', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'M001',
    source: eventForgeSource,
    executableSource: eventForgeSource,
    tests: simpleTests,
    functionNames
  }, { timeoutMs: 300 });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, false);
});

test('runner ignores a forged wire result without the per-job nonce', async () => {
  const spawn = spawnWireWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    send({ jobId: job.jobId, status: 'completed', passed: true, tests: [] });
  });
  const result = await runWorkerJob(spawn, {
    jobId: 'M001',
    source: 'function f() { return 0; }',
    executableSource: 'function f() { return 0; }',
    tests: simpleTests,
    functionNames
  }, { timeoutMs: 50, jobStartTimeoutMs: 25 });
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.name, 'WorkerStartError');
});

test('runner ignores a forged final result with the wrong per-job nonce', async () => {
  const spawn = spawnWireWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId, nonce: job.nonce });
    send({ jobId: job.jobId, nonce: 'forged-wire-nonce', status: 'completed', passed: true, tests: [] });
  });
  const result = await runWorkerJob(spawn, {
    jobId: 'M001',
    source: 'function f() { return 0; }',
    executableSource: 'function f() { return 0; }',
    tests: simpleTests,
    functionNames
  }, { timeoutMs: 40, jobStartTimeoutMs: 25 });
  assert.equal(result.status, 'timeout');
});

test('arithmetic mutation edits the real operator rather than a block comment', () => {
  const source = 'function add(a, b) { return a /* + */ + b; }';
  const result = generateMutants(source);
  const arithmetic = result.mutants.find((mutant) => mutant.operator === 'arithmetic-swap');
  assert.ok(arithmetic);
  assert.equal(arithmetic.mutatedSource, 'function add(a, b) { return a /* + */ - b; }');
});

test('arithmetic mutation edits the real operator rather than a line comment', () => {
  const source = 'function add(a, b) { return a // +\n  + b; }';
  const result = generateMutants(source);
  const arithmetic = result.mutants.find((mutant) => mutant.operator === 'arithmetic-swap');
  assert.ok(arithmetic);
  assert.equal(arithmetic.mutatedSource, 'function add(a, b) { return a // +\n  - b; }');
});

test('comparison mutation edits the real operator rather than a comment', () => {
  const source = 'function within(a, b) { return a /* < */ < b; }';
  const result = generateMutants(source);
  const boundary = result.mutants.find((mutant) => mutant.operator === 'comparison-boundary');
  assert.ok(boundary);
  assert.equal(boundary.mutatedSource, 'function within(a, b) { return a /* < */ <= b; }');
});

test('campaign stops without killed mutants or a score when the baseline tests fail', async () => {
  const spawn = spawnWireWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId, nonce: job.nonce });
    send({ jobId: job.jobId, nonce: job.nonce, status: 'completed', passed: false, tests: [], firstFailure: { id: 'T001', name: 'failing', functionName: 'f' } });
  });
  const result = await runMutationCampaign({
    source: 'function f() { return 1; }',
    tests: [{ id: 'T001', name: 'wrong baseline', functionName: 'f', args: [], operator: '==', expected: 2 }],
    functionNames,
    mutants: [{
      id: 'M001',
      operator: 'test-operator',
      operatorLabel: 'Test operator',
      operatorVersion: '1.0.0',
      line: 1,
      column: 1,
      original: '1',
      replacement: '2',
      description: 'test mutation',
      edits: [],
      metadata: { mutationKind: 'unknown' },
      mutatedSource: 'function f() { return 2; }',
      normalizedHash: 'm001',
      diff: '- 1\n+ 2'
    }],
    spawnWorker: spawn,
    timeoutMs: 100,
    concurrency: 1
  });
  assert.equal(result.baseline.passed, false);
  assert.equal(result.baselineUsable, false);
  assert.equal(result.results.length, 0);
  assert.equal(result.counts.killed, 0);
  assert.equal(mutationScore(result.counts).value, null);
});

test('instrumentation covers unbraced if consequent and alternate statements', () => {
  const source = 'function f(x) {\n  if (x)\n    return 1;\n  else\n    return 0;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  assert.ok(instrumented.lineMap.includes(3));
  assert.ok(instrumented.lineMap.includes(5));
  const truthy = executeTestSuite({
    jobId: 'unbraced-if-true',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'truthy', functionName: 'f', args: [true], operator: '==', expected: 1 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  const falsy = executeTestSuite({
    jobId: 'unbraced-if-false',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'falsy', functionName: 'f', args: [false], operator: '==', expected: 0 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  assert.equal(truthy.passed, true);
  assert.equal(falsy.passed, true);
  assert.ok(truthy.coverage.hitLines.includes(3));
  assert.ok(!truthy.coverage.hitLines.includes(5));
  assert.ok(falsy.coverage.hitLines.includes(5));
  assert.ok(!falsy.coverage.hitLines.includes(3));
});

test('instrumentation covers unbraced while, for, and do loop bodies with valid syntax', () => {
  const source = 'function f(n) {\n  let i = 0;\n  while (i < n)\n    i = i + 1;\n  for (let j = 0; j < n; j = j + 1)\n    i = i + 1;\n  do\n    i = i + 1;\n  while (i < 0);\n  return i;\n}\n';
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  assert.ok(instrumented.lineMap.includes(4));
  assert.ok(instrumented.lineMap.includes(6));
  assert.ok(instrumented.lineMap.includes(8));
  const result = executeTestSuite({
    jobId: 'unbraced-loops',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: [{ id: 'T001', name: 'loops', functionName: 'f', args: [1], operator: '==', expected: 3 }],
    functionNames: ['f'],
    lineMap: instrumented.lineMap
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  assert.ok(result.coverage.hitLines.includes(4));
  assert.ok(result.coverage.hitLines.includes(6));
  assert.ok(result.coverage.hitLines.includes(8));
});

test('parser rejects identifiers reserved for coverage instrumentation', () => {
  const sources = [
    'function f() { __ml_hit(1); return 1; }',
    'function __ml_hook() { return 1; }',
    'function f() { const __ml_value = 1; return __ml_value; }'
  ];
  for (const source of sources) {
    assert.throws(() => parseSource(source), /__ml_/i);
  }
});

test('parser rejects arguments capture of the coverage callback', () => {
  assert.throws(
    () => parseSource('function f() { arguments[0](1); return 1; }'),
    /arguments/i
  );
});

test('diffLines handles a 2000-line single-site change quickly and correctly', () => {
  const beforeLines = [];
  const afterLines = [];
  for (let index = 1; index <= 2000; index += 1) {
    beforeLines.push(`line ${index}`);
    afterLines.push(index === 1000 ? `changed line ${index}` : `line ${index}`);
  }
  let diff = null;
  let bestMs = Infinity;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = performance.now();
    diff = diffLines(beforeLines.join('\n'), afterLines.join('\n'));
    bestMs = Math.min(bestMs, performance.now() - started);
  }
  assert.equal(diff.removed, 1);
  assert.equal(diff.added, 1);
  assert.equal(diff.ops.find((op) => op.type === 'remove').beforeLine, 1000);
  assert.equal(diff.ops.find((op) => op.type === 'add').afterLine, 1000);
  assert.ok(diff.unified.includes('- line 1000'));
  assert.ok(diff.unified.includes('+ changed line 1000'));
  assert.ok(bestMs < 40, `single-site diff took ${bestMs.toFixed(2)} ms`);
});

test('argument-order wording does not claim runtime type knowledge for bare identifiers', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const devpost = readFileSync(new URL('../DEVPOST_SUBMISSION_COPY.md', import.meta.url), 'utf8');
  for (const text of [readme, devpost]) {
    assert.equal(text.includes('same-type'), false);
  }
  assert.match(readme, /same static kind/i);
  assert.match(readme, /not because their runtime types are known/i);
  assert.match(devpost, /same static kind/i);
  assert.match(devpost, /not as proof that their runtime types match/i);
});
