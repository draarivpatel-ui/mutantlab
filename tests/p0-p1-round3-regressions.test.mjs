import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSource } from '../src/parser.mjs';
import { runWorkerJob } from '../src/runner.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const prototypeSetterExploitSource = `function f() {
  __ml_hit(1);
  const arrayProtoGetter = [].__lookupGetter__('__proto__');
  const arrayProto = arrayProtoGetter.call([]);
  arrayProto.__defineSetter__('0', function() { throw new Error('array index setter intercepted'); });
  const objectProtoGetter = ({}).__lookupGetter__('__proto__');
  const objectProto = objectProtoGetter.call({});
  objectProto.__defineSetter__('passed', function() { throw new Error('object property setter intercepted'); });
  return { passed: true };
}`;

function listen(server) {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
}

function close(server) {
  return new Promise((resolvePromise) => server.close(resolvePromise));
}

function runNode(script, args, env, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [script, ...args], {
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    const done = (result) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => done({ code: -1, signal: null, stdout, stderr: String(error) }));
    child.on('close', (code, signal) => done({ code, signal, stdout, stderr }));
  });
}

test('worker coverage, results, and serialization survive prototype setter exploitation', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'prototype-setter-exploit',
    source: prototypeSetterExploitSource,
    executableSource: prototypeSetterExploitSource,
    tests: [{
      id: 'T001',
      name: 'returns an object with a poisoned key',
      functionName: 'f',
      args: [],
      operator: '~=',
      expected: { passed: true }
    }],
    functionNames: ['f'],
    lineMap: [1]
  }, { timeoutMs: 400 });

  assert.equal(result.status, 'completed');
  assert.equal(result.passed, true);
  assert.equal(result.tests.length, 1);
  assert.equal(result.tests[0].passed, true);
  assert.equal(result.tests[0].actual.passed, true);
  assert.deepEqual(result.coverage.hitLines, [1]);
});

test('parser blocks legacy prototype accessor helpers used to reach shared prototypes', () => {
  const sources = [
    `function f() { const getter = [].__lookupGetter__('__proto__'); return 1; }`,
    `function f() { const setter = [].__lookupSetter__('__proto__'); return 1; }`,
    `function f() { ({}).__defineSetter__('passed', function() {}); return 1; }`,
    `function f() { ({}).__defineGetter__('passed', function() { return true; }); return 1; }`
  ];
  for (const source of sources) {
    assert.throws(() => parseSource(source), /legacy prototype accessor/i);
  }
});

test('browser smoke bind failure removes the temporary Chrome profile', async () => {
  const smokePath = fileURLToPath(new URL('./browser-smoke.mjs', import.meta.url));
  const smokeSource = readFileSync(smokePath, 'utf8');
  assert.match(smokeSource, /server\.once\('error'/);

  const blocker = createNetServer();
  await listen(blocker);
  const blockedPort = blocker.address().port;
  const tempParent = mkdtempSync(join(tmpdir(), 'mutantlab-smoke-bind-test-'));
  let run = null;
  try {
    run = await runNode(
      smokePath,
      ['--port', String(blockedPort)],
      { ...process.env, TMPDIR: tempParent },
      tempParent
    );
  } finally {
    await close(blocker);
  }

  try {
    assert.notEqual(run.code, 0);
    assert.match(run.stderr, /EADDRINUSE|listen/i);
    const leakedProfiles = readdirSync(tempParent).filter((name) => name.startsWith('mutantlab-smoke-'));
    assert.deepEqual(leakedProfiles, []);
  } finally {
    rmSync(tempParent, { recursive: true, force: true });
  }
});
