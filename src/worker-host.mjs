import { runWorkerJob } from './runner.mjs';

export function spawnBrowserWorker() {
  const worker = new Worker(new URL('./worker-entry.mjs', import.meta.url), {
    type: 'module',
    name: 'mutantlab-isolated-run'
  });
  return {
    postMessage(job) {
      worker.postMessage(job);
    },
    terminate() {
      worker.terminate();
    },
    onMessage(callback) {
      worker.addEventListener('message', (event) => callback(event.data));
    },
    onError(callback) {
      worker.addEventListener('error', (event) => {
        callback({
          name: 'WorkerError',
          message: event.message || 'worker script failed'
        });
      });
      worker.addEventListener('messageerror', () => {
        callback({
          name: 'WorkerMessageError',
          message: 'worker returned data that could not be deserialized'
        });
      });
    }
  };
}

export async function probeBrowserWorker(timeoutMs = 500) {
  const probe = {
    jobId: 'worker-probe',
    source: 'function probe() { return 1; }',
    executableSource: 'function probe() { return 1; }',
    tests: [
      { id: 'T001', name: 'probe', functionName: 'probe', args: [], operator: '==', expected: 1 }
    ],
    functionNames: ['probe']
  };
  const result = await runWorkerJob(spawnBrowserWorker, probe, { timeoutMs });
  return {
    ok: result.status === 'completed' && result.passed === true,
    result
  };
}
