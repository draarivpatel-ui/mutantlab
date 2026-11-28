import test from 'node:test';
import assert from 'node:assert/strict';
import { runMutationCampaign, runWorkerJob } from '../src/runner.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const source = 'function f() { return 1; }';
const tests = [{ id: 'T001', name: 'returns one', functionName: 'f', args: [], operator: '==', expected: 1 }];
const functionNames = ['f'];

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

function spawnScriptedWorker(script) {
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

function completedScript(status = 'completed', passed = true) {
  return (job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    send({ jobId: job.jobId, status, passed, tests: [], firstFailure: passed ? null : { name: 'failure' }, coverage: null });
  };
}

async function campaignFor(mutants, options = {}) {
  return runMutationCampaign({
    source,
    tests,
    functionNames,
    mutants,
    spawnWorker: spawnNodeWorker,
    timeoutMs: options.timeoutMs ?? 300,
    concurrency: options.concurrency ?? 2,
    signal: options.signal ?? null,
    onProgress: options.onProgress ?? null
  });
}

test('runWorkerJob completes a real worker run', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'job',
    source,
    executableSource: source,
    tests,
    functionNames
  }, { timeoutMs: 300 });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});

test('runWorkerJob records worker duration and post-start duration separately', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'job',
    source,
    executableSource: source,
    tests,
    functionNames
  }, { timeoutMs: 300 });
  assert.equal(typeof result.workerDurationMs, 'number');
  assert.equal(typeof result.durationMs, 'number');
});

test('runWorkerJob classifies an infinite loop as timeout', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'loop',
    source: 'function f() { while (true) {} }',
    executableSource: 'function f() { while (true) {} }',
    tests,
    functionNames
  }, { timeoutMs: 80 });
  assert.equal(result.status, 'timeout');
});

test('runWorkerJob terminates a memory-allocating busy mutant as timeout', async () => {
  const memoryBusySource = `function f() {
    const chunks = [];
    while (chunks.length < 1000) {
      chunks.push(new Array(1000).fill(chunks.length));
    }
    while (true) {}
  }`;
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'memory-loop',
    source: memoryBusySource,
    executableSource: memoryBusySource,
    tests,
    functionNames
  }, { timeoutMs: 100 });
  assert.equal(result.status, 'timeout');
});

test('runWorkerJob lockdown removes reflection and process capabilities even after constructor escape', async () => {
  const source = 'function f() { const Escape = ({}).constructor.constructor; const world = Escape("return globalThis")(); return world.Object === undefined && world.process === undefined && world.postMessage === undefined && Math.random === undefined ? 1 : 0; }';
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'job-lockdown',
    source,
    executableSource: source,
    tests: [{ id: 'T001', name: 'lockdown holds', functionName: 'f', args: [], operator: '==', expected: 1 }],
    functionNames: ['f']
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
});

test('runWorkerJob reports invalid mutant syntax', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'bad',
    source: 'function f( {',
    executableSource: 'function f( {',
    tests,
    functionNames
  }, { timeoutMs: 300 });
  assert.equal(result.status, 'invalid');
});

test('runWorkerJob reports a missing ready handshake as invalid', async () => {
  const spawn = () => ({
    postMessage() {},
    terminate() {},
    onMessage() {},
    onError() {}
  });
  const result = await runWorkerJob(spawn, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 20, startupTimeoutMs: 30 });
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.name, 'WorkerStartupError');
});

test('runWorkerJob reports a worker that never starts execution as invalid', async () => {
  const spawn = spawnScriptedWorker(() => {});
  const result = await runWorkerJob(spawn, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 20, jobStartTimeoutMs: 30 });
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.name, 'WorkerStartError');
});

test('runWorkerJob times out after execution starts', async () => {
  const spawn = spawnScriptedWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
  });
  const result = await runWorkerJob(spawn, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 35 });
  assert.equal(result.status, 'timeout');
  assert.ok(result.durationMs >= 30);
});

test('runWorkerJob ignores messages for another job id', async () => {
  const spawn = spawnScriptedWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    send({ jobId: 'other', status: 'completed', passed: false, tests: [] });
    send({ jobId: job.jobId, status: 'completed', passed: true, tests: [] });
  });
  const result = await runWorkerJob(spawn, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 100 });
  assert.equal(result.passed, true);
});

test('runWorkerJob surfaces worker errors as invalid', async () => {
  const spawn = spawnScriptedWorker((job, send, fail) => {
    fail(new Error('worker crashed'));
  });
  const result = await runWorkerJob(spawn, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 100 });
  assert.equal(result.status, 'invalid');
  assert.match(result.error.message, /worker crashed/);
});

test('runWorkerJob surfaces spawn failure as invalid', async () => {
  const result = await runWorkerJob(() => { throw new Error('no workers'); }, { jobId: 'x', source, tests, functionNames }, { timeoutMs: 100 });
  assert.equal(result.status, 'invalid');
  assert.match(result.error.message, /no workers/);
});

test('campaign classifies killed and survived mutants with real workers', async () => {
  const result = await campaignFor([
    fakeMutant('M001', 'function f() { return 2; }'),
    fakeMutant('M002', 'function f() { return 1; }')
  ]);
  assert.equal(result.counts.killed, 1);
  assert.equal(result.counts.survived, 1);
});

test('campaign baseline passes and reports coverage when instrumentation is supplied', async () => {
  const lineMap = [1];
  const instrumented = 'function f() {__ml_hit(1); return 1; }';
  const result = await runMutationCampaign({
    source,
    tests,
    functionNames,
    mutants: [],
    spawnWorker: spawnNodeWorker,
    timeoutMs: 300,
    concurrency: 1,
    instrumentedSource: instrumented,
    lineMap
  });
  assert.equal(result.baseline.passed, true);
  assert.equal(result.baseline.coverage.percent, 100);
});

test('campaign returns mutants in input order rather than completion order', async () => {
  let index = 0;
  const spawn = spawnScriptedWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    const delay = job.jobId === 'M001' ? 30 : 1;
    setTimeout(() => {
      index += 1;
      send({ jobId: job.jobId, status: 'completed', passed: true, tests: [], firstFailure: null });
    }, delay);
  });
  const result = await runMutationCampaign({
    source,
    tests,
    functionNames,
    mutants: [fakeMutant('M001', source), fakeMutant('M002', source)],
    spawnWorker: spawn,
    timeoutMs: 200,
    concurrency: 2
  });
  assert.deepEqual(result.results.map((item) => item.mutant.id), ['M001', 'M002']);
  assert.ok(index >= 0);
});

test('campaign emits progress events with monotonic completion counts', async () => {
  const events = [];
  const result = await campaignFor([fakeMutant('M001', 'function f() { return 1; }')], {
    onProgress(event) {
      if (event.completedUnits !== undefined) {
        events.push(event.completedUnits);
      }
    }
  });
  assert.equal(result.counts.survived, 1);
  assert.deepEqual(events, [...events].sort((a, b) => a - b));
  assert.ok(events.at(-1) >= 2);
});

test('campaign cancellation terminates active work and marks the run canceled', async () => {
  const controller = new AbortController();
  const promise = campaignFor([
    fakeMutant('M001', 'function f() { while (true) {} }'),
    fakeMutant('M002', 'function f() { while (true) {} }')
  ], { signal: controller.signal, timeoutMs: 1000, concurrency: 2 });
  setTimeout(() => controller.abort(), 180);
  const result = await promise;
  assert.equal(result.canceled, true);
});

test('campaign stops early when the baseline worker result is invalid', async () => {
  const spawn = spawnScriptedWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    if (job.jobId === 'baseline') {
      send({ jobId: job.jobId, status: 'invalid', error: { name: 'Error', message: 'bad baseline' }, tests: [] });
    } else {
      send({ jobId: job.jobId, status: 'completed', passed: true, tests: [] });
    }
  });
  const result = await runMutationCampaign({
    source,
    tests,
    functionNames,
    mutants: [fakeMutant('M001', source)],
    spawnWorker: spawn,
    timeoutMs: 100,
    concurrency: 1
  });
  assert.equal(result.baselineUsable, false);
  assert.equal(result.results.length, 0);
});

test('campaign counts invalid and timeout outcomes separately', async () => {
  const result = await campaignFor([
    fakeMutant('M001', 'function f( {'),
    fakeMutant('M002', 'function f() { while (true) {} }')
  ], { timeoutMs: 80, concurrency: 2 });
  assert.equal(result.counts.invalid, 1);
  assert.equal(result.counts.timeout, 1);
});

test('campaign handles an empty mutant set honestly', async () => {
  const result = await campaignFor([]);
  assert.equal(result.results.length, 0);
  assert.equal(result.counts.killed, 0);
  assert.equal(result.baseline.passed, true);
});

test('scripted worker results classify through the central classifier only', async () => {
  const spawn = spawnScriptedWorker((job, send) => {
    send({ type: 'mutantlab-job-started', jobId: job.jobId });
    send({ jobId: job.jobId, status: 'completed', passed: job.jobId !== 'M001', tests: [], firstFailure: job.jobId === 'M001' ? { name: 'failure' } : null });
  });
  const result = await runMutationCampaign({
    source,
    tests,
    functionNames,
    mutants: [fakeMutant('M001', source), fakeMutant('M002', source)],
    spawnWorker: spawn,
    timeoutMs: 100,
    concurrency: 2
  });
  assert.deepEqual(result.results.map((item) => item.outcome), ['killed', 'survived']);
});
