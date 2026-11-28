import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkerJob } from '../src/runner.mjs';
import { spawnNodeWorker } from './helpers/node-worker.mjs';

const objectPrototypeDescriptorExploitSource = `function f() {
  __ml_hit(1);
  const objectProtoGetter = ({}).__lookupGetter__('__proto__');
  const objectProto = objectProtoGetter.call({});
  objectProto.get = function poisonedGet() { return function() {}; };
  objectProto.set = function poisonedSet() { return function() {}; };
  return { passed: true };
}`;

test('worker result descriptors ignore Object.prototype get and set pollution', async () => {
  const result = await runWorkerJob(spawnNodeWorker, {
    jobId: 'object-prototype-descriptor-exploit',
    source: objectPrototypeDescriptorExploitSource,
    executableSource: objectPrototypeDescriptorExploitSource,
    tests: [{
      id: 'T001',
      name: 'returns an object after descriptor pollution',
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
