import { classifyMutantRun, countOutcomes } from './classifier.mjs';

function hostNow() {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now();
  }
  return Date.now();
}

function errorPayload(error) {
  return {
    name: error && error.name ? error.name : 'Error',
    message: error && error.message ? error.message : String(error)
  };
}

function createWireNonce() {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('secure randomness is required for worker job authentication');
}

export function runWorkerJob(spawnWorker, job, options = {}) {
  const timeoutMs = options.timeoutMs ?? 150;
  const signal = options.signal ?? null;
  const started = hostNow();

  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve({ jobId: job.jobId, status: 'cancelled', durationMs: 0 });
      return;
    }

    let nonce;
    try {
      nonce = createWireNonce();
    } catch (error) {
      resolve({
        jobId: job.jobId,
        status: 'invalid',
        error: errorPayload(error),
        durationMs: hostNow() - started
      });
      return;
    }
    const wireJob = { ...job, nonce };

    let worker;
    try {
      worker = spawnWorker();
    } catch (error) {
      resolve({
        jobId: job.jobId,
        status: 'invalid',
        error: errorPayload(error),
        durationMs: hostNow() - started
      });
      return;
    }

    let settled = false;
    let timer = null;
    let startupTimer = null;
    let awaitingStartTimer = null;
    let clockStarted = started;
    const finish = (payload) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      if (startupTimer) {
        clearTimeout(startupTimer);
      }
      if (awaitingStartTimer) {
        clearTimeout(awaitingStartTimer);
      }
      if (signal && abortHandler) {
        signal.removeEventListener?.('abort', abortHandler);
      }
      try {
        worker.terminate();
      } catch {
        // Worker termination failure does not change the structured outcome.
      }
      const workerDurationMs = payload && typeof payload.durationMs === 'number' ? payload.durationMs : null;
      const payloadWithoutNonce = { ...(payload || {}) };
      delete payloadWithoutNonce.nonce;
      resolve({
        jobId: job.jobId,
        ...payloadWithoutNonce,
        workerDurationMs,
        durationMs: hostNow() - clockStarted
      });
    };

    const abortHandler = () => {
      finish({ status: 'cancelled' });
    };

    let jobPosted = false;
    const startTimeout = () => {
      if (timer) {
        clearTimeout(timer);
      }
      if (startupTimer) {
        clearTimeout(startupTimer);
      }
      if (awaitingStartTimer) {
        clearTimeout(awaitingStartTimer);
      }
      timer = setTimeout(() => {
        finish({
          status: 'timeout',
          timeoutMs,
          tests: []
        });
      }, timeoutMs);
    };
    const postJob = () => {
      if (jobPosted || settled) {
        return;
      }
      jobPosted = true;
      worker.postMessage(wireJob);
      awaitingStartTimer = setTimeout(() => {
        finish({
          status: 'invalid',
          error: {
            name: 'WorkerStartError',
            message: 'worker accepted the job but did not start execution'
          },
          tests: []
        });
      }, options.jobStartTimeoutMs ?? 1000);
    };
    startupTimer = setTimeout(() => {
      finish({
        status: 'invalid',
        error: {
          name: 'WorkerStartupError',
          message: 'worker did not signal readiness before the startup budget elapsed'
        },
        tests: []
      });
    }, options.startupTimeoutMs ?? 1000);
    try {
      worker.onMessage((message) => {
        if (message && message.type === 'mutantlab-worker-ready') {
          clearTimeout(startupTimer);
          startupTimer = null;
          postJob();
          return;
        }
        if (message && message.type === 'mutantlab-job-started' && message.jobId === job.jobId && message.nonce === nonce) {
          clockStarted = hostNow();
          startTimeout();
          return;
        }
        if (!message || message.jobId !== job.jobId || message.nonce !== nonce) {
          return;
        }
        finish(message);
      });
      worker.onError((error) => {
        clearTimeout(startupTimer);
        finish({
          status: 'invalid',
          error: errorPayload(error),
          tests: []
        });
      });
      signal?.addEventListener?.('abort', abortHandler, { once: true });
    } catch (error) {
      clearTimeout(startupTimer);
      finish({
        status: 'invalid',
        error: errorPayload(error),
        tests: []
      });
    }
  });
}

function notifyProgress(onProgress, event) {
  if (!onProgress) {
    return;
  }
  try {
    onProgress(event);
  } catch {
    // Progress rendering must never change execution results.
  }
}

function coverageFromBaseline(rawCoverage) {
  if (!rawCoverage) {
    return null;
  }
  const hitLines = rawCoverage.hitLines || [];
  const totalLines = rawCoverage.totalLines || 0;
  return {
    hitLines,
    totalLines,
    hitCount: hitLines.length,
    percent: totalLines === 0 ? 100 : (hitLines.length / totalLines) * 100
  };
}

export async function runMutationCampaign(config) {
  const {
    source,
    tests,
    functionNames,
    mutants,
    spawnWorker,
    timeoutMs = 150,
    concurrency = 2,
    signal = null,
    instrumentedSource = null,
    lineMap = null,
    onProgress = null
  } = config;

  const totalUnits = mutants.length + 1;
  let completedUnits = 0;

  const baselineJob = {
    jobId: 'baseline',
    source,
    executableSource: instrumentedSource ?? source,
    tests,
    functionNames,
    lineMap
  };
  notifyProgress(onProgress, { type: 'baseline-started', totalUnits });
  const baselineRaw = await runWorkerJob(spawnWorker, baselineJob, { timeoutMs, signal });
  completedUnits += 1;
  notifyProgress(onProgress, { type: 'baseline-complete', completedUnits, totalUnits, status: baselineRaw.status });

  const baseline = {
    raw: baselineRaw,
    passed: baselineRaw.status === 'completed' && baselineRaw.passed === true,
    coverage: coverageFromBaseline(baselineRaw.coverage)
  };

  if (baselineRaw.status === 'cancelled' || Boolean(signal && signal.aborted)) {
    return {
      baseline,
      results: [],
      counts: countOutcomes([]),
      canceled: true,
      baselineUsable: false,
      completedUnits,
      totalUnits
    };
  }

  if (baselineRaw.status === 'invalid' || baseline.passed !== true) {
    return {
      baseline,
      results: [],
      counts: countOutcomes([]),
      canceled: false,
      baselineUsable: false,
      completedUnits,
      totalUnits
    };
  }

  const results = new Array(mutants.length);
  let nextIndex = 0;
  const poolSize = Math.max(1, Math.min(concurrency, mutants.length));

  const workerLoop = async () => {
    while (nextIndex < mutants.length) {
      if (signal && signal.aborted) {
        return;
      }
      const index = nextIndex;
      nextIndex += 1;
      const mutant = mutants[index];
      notifyProgress(onProgress, { type: 'mutant-started', mutant, completedUnits, totalUnits });
      const job = {
        jobId: mutant.id,
        source: mutant.mutatedSource,
        executableSource: mutant.mutatedSource,
        tests,
        functionNames
      };
      const raw = await runWorkerJob(spawnWorker, job, { timeoutMs, signal });
      const classified = classifyMutantRun(mutant, raw);
      results[index] = {
        mutant,
        raw,
        ...classified
      };
      completedUnits += 1;
      notifyProgress(onProgress, {
        type: 'mutant-complete',
        mutant,
        outcome: classified.outcome,
        completedUnits,
        totalUnits
      });
      if (raw.status === 'cancelled') {
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: poolSize }, () => workerLoop()));

  const completedResults = results.filter(Boolean);
  const canceled = Boolean(signal && signal.aborted) || completedResults.some((result) => result.outcome === 'cancelled');
  return {
    baseline,
    results: completedResults,
    counts: countOutcomes(completedResults),
    canceled,
    baselineUsable: true,
    completedUnits,
    totalUnits
  };
}
