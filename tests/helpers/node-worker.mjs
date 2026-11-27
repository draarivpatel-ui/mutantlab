import { Worker } from 'node:worker_threads';

export function spawnNodeWorker() {
  const worker = new Worker(new URL('../../src/worker-entry.mjs', import.meta.url), { execArgv: [] });
  return {
    postMessage(job) {
      worker.postMessage(job);
    },
    terminate() {
      worker.terminate();
    },
    onMessage(callback) {
      worker.on('message', callback);
    },
    onError(callback) {
      worker.on('error', callback);
    }
  };
}
