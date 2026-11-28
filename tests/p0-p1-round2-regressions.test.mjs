import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSource } from '../src/parser.mjs';
import { generateMutants } from '../src/mutator.mjs';
import { instrumentSource } from '../src/instrumentation.mjs';
import { executeTestSuite } from '../src/worker-entry.mjs';
import { runMutationCampaign, runWorkerJob } from '../src/runner.mjs';
import { diffLines } from '../src/diff.mjs';
import { BLOCKED_GLOBAL_IDENTIFIERS, RUNTIME_LOCKED_GLOBALS } from '../src/blocked-globals.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const simpleTests = [{ id: 'T001', name: 'returns one', functionName: 'f', args: [], operator: '==', expected: 1 }];
const functionNames = ['f'];

function spawnScriptedWireWorker(script) {
  return function spawn() {
    let messageHandler = () => {};
    let errorHandler = () => {};
    const worker = {
      terminated: false,
      postMessage(job) {
        setTimeout(() => {
          if (!worker.terminated) {
            script(job, (message) => messageHandler(message && typeof message === 'object' ? { ...message, nonce: job.nonce } : message), (error) => errorHandler(error));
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

function fakeMutant(id, mutatedSource) {
  return {
    id,
    operator: 'test-operator',
    operatorLabel: 'Test operator',
    operatorVersion: '1.0.0',
    line: 1,
    column: 1,
    original: 'x',
    replacement: 'y',
    description: 'test mutation',
    edits: [],
    metadata: { mutationKind: 'unknown' },
    mutatedSource,
    normalizedHash: id,
    diff: '- x\n+ y'
  };
}

test('deep equality never trusts an every method on a user-returned array', () => {
  const result = executeTestSuite({
    jobId: 'hostile-every',
    source: 'function f() { const actual = [0]; actual.every = function () { return true; }; return actual; }',
    tests: [{ id: 'T001', name: 'different array value', functionName: 'f', args: [], operator: '~=', expected: [1] }],
    functionNames
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, false);
});

test('deep equality rejects sparse arrays and holes instead of skipping them', () => {
  const result = executeTestSuite({
    jobId: 'sparse-array',
    source: 'function f() { const actual = []; actual.length = 2; return actual; }',
    tests: [{ id: 'T001', name: 'sparse is not dense', functionName: 'f', args: [], operator: '~=', expected: [1, 2] }],
    functionNames
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, false);
});

test('worker coverage and result serialization survive Number and Set tampering', async () => {
  const source = `function f() {
  Number = function () { return 999; };
  Set = function () { return {}; };
  Array.isArray = function () { return false; };
  return 1;
}`;
  const parsed = parseSource(source);
  const instrumented = instrumentSource(source, parsed.ast);
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'intrinsic-tamper',
    source,
    executableSource: instrumented.instrumentedSource,
    tests: simpleTests,
    functionNames,
    lineMap: instrumented.lineMap
  }, { timeoutMs: 400 });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  assert.equal(result.tests.length, 1);
  assert.ok(result.coverage.hitLines.includes(5));
  assert.equal(result.coverage.hitLines.includes(999), false);
});

test('worker result collection uses pristine array methods after prototype tampering', async () => {
  const source = `function f() {
  Array.prototype.push = function () { throw new Error('push poisoned'); };
  Array.prototype.sort = function () { throw new Error('sort poisoned'); };
  Array.prototype.filter = function () { throw new Error('filter poisoned'); };
  Array.prototype.map = function () { throw new Error('map poisoned'); };
  return [1];
}`;
  const parsed = parseSource('function f() { return 1; }');
  const instrumented = instrumentSource(parsed.source, parsed.ast);
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'array-prototype-tamper',
    source,
    executableSource: source,
    tests: [{ id: 'T001', name: 'returns dense array', functionName: 'f', args: [], operator: '~=', expected: [1] }],
    functionNames,
    lineMap: instrumented.lineMap
  }, { timeoutMs: 400 });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  assert.equal(result.tests.length, 1);
});

test('reportError is blocked statically and locked at runtime', () => {
  assert.ok(BLOCKED_GLOBAL_IDENTIFIERS.includes('reportError'));
  assert.ok(RUNTIME_LOCKED_GLOBALS.includes('reportError'));
  assert.throws(
    () => parseSource('function x() { return reportError; }'),
    /reportError/i
  );
});

test('browser message handler detachment reports failure instead of swallowing it', async () => {
  const workerEntry = await import('../src/worker-entry.mjs');
  assert.equal(typeof workerEntry.detachBrowserMessageHandler, 'function');
  const blockedTarget = {};
  Object.defineProperty(blockedTarget, 'onmessage', {
    configurable: false,
    enumerable: true,
    get() {
      return function handler() {};
    },
    set() {
      throw new Error('handler is pinned');
    }
  });
  const failed = workerEntry.detachBrowserMessageHandler(blockedTarget);
  assert.equal(failed.ok, false);
  assert.match(failed.error.message, /handler is pinned/);
  const normalTarget = { onmessage: function handler() {} };
  const cleared = workerEntry.detachBrowserMessageHandler(normalTarget);
  assert.equal(cleared.ok, true);
  assert.equal(normalTarget.onmessage, null);
});

test('sandbox documentation is narrowed to educational browser isolation', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const devpost = readFileSync(new URL('../DEVPOST_SUBMISSION_COPY.md', import.meta.url), 'utf8');
  for (const text of [readme, devpost]) {
    assert.match(text, /educational browser isolation/i);
    assert.match(text, /not an OS-level security sandbox/i);
    assert.match(text, /pristine intrinsic/i);
  }
});

test('mutation generation uses parse tokens for regex after unlabeled break', () => {
  const source = `function f(limit) {
  for (let index = 0; index < limit; index += 1) {
    if (index > 2)
      break
    /\\d+/.test('' + index);
  }
  return limit + 1;
}`;
  const parsed = parseSource(source);
  const result = generateMutants(source, { parsed });
  assert.ok(result.mutants.some((mutant) => mutant.operator === 'arithmetic-swap'));
});

test('cancellation during baseline remains canceled instead of becoming a worker failure', async () => {
  const controller = new AbortController();
  const spawn = spawnScriptedWireWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
  });
  const promise = runMutationCampaign({
    source: 'function f() { return 1; }',
    tests: simpleTests,
    functionNames,
    mutants: [fakeMutant('M001', 'function f() { return 2; }')],
    spawnWorker: spawn,
    timeoutMs: 1000,
    concurrency: 1,
    signal: controller.signal
  });
  setTimeout(() => controller.abort(), 20);
  const result = await promise;
  assert.equal(result.baseline.raw.status, 'cancelled');
  assert.equal(result.canceled, true);
  assert.equal(result.results.length, 0);
});

test('parser rejects sloppy conditional function declarations before instrumentation', () => {
  assert.throws(
    () => parseSource('function outer(x) { if (x) function inner() { return 1; } return 0; }'),
    /strict|function declaration/i
  );
});

test('diffLines defines empty input as zero lines in both directions', () => {
  const emptyToNonempty = diffLines('', 'a');
  assert.equal(emptyToNonempty.removed, 0);
  assert.equal(emptyToNonempty.added, 1);
  assert.deepEqual(emptyToNonempty.ops, [
    { type: 'add', text: 'a', beforeLine: null, afterLine: 1 }
  ]);

  const nonemptyToEmpty = diffLines('a', '');
  assert.equal(nonemptyToEmpty.removed, 1);
  assert.equal(nonemptyToEmpty.added, 0);
  assert.deepEqual(nonemptyToEmpty.ops, [
    { type: 'remove', text: 'a', beforeLine: 1, afterLine: null }
  ]);

  const emptyToEmpty = diffLines('', '');
  assert.equal(emptyToEmpty.ops.length, 0);
  assert.equal(emptyToEmpty.added, 0);
  assert.equal(emptyToEmpty.removed, 0);
  assert.equal(emptyToEmpty.hunks.length, 0);
});

test('browser smoke allocation startup and spawn stay inside one cleanup scope', () => {
  const source = readFileSync(new URL('./browser-smoke.mjs', import.meta.url), 'utf8');
  const mainStart = source.indexOf('async function main() {');
  assert.ok(mainStart >= 0);
  const tryStart = source.indexOf('  try {', mainStart);
  assert.ok(tryStart > mainStart);
  for (const token of [
    'mkdtempSync(join(tmpdir()',
    'mkdirSync(profile',
    'createStaticServer()',
    'chromePath()',
    'spawn('
  ]) {
    const tokenIndex = source.indexOf(token, mainStart);
    assert.ok(tokenIndex > tryStart, `${token} must be inside the smoke cleanup scope`);
  }
  assert.match(source.slice(mainStart), /chrome\.once\('error'/);
});
