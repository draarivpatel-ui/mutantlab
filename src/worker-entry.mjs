import { RUNTIME_LOCKED_GLOBALS } from './blocked-globals.mjs';

const IntrinsicObject = Object;
const IntrinsicFunction = Function;
const intrinsicPerformance = typeof performance !== 'undefined' ? performance : null;
const IntrinsicDate = typeof Date !== 'undefined' ? Date : null;
const globalRef = typeof globalThis !== 'undefined' ? globalThis : undefined;
const hostPostMessage = globalRef && typeof globalRef.postMessage === 'function'
  ? globalRef.postMessage.bind(globalRef)
  : null;
const SHADOW_PARAMETER_NAMES = [...new Set([
  ...RUNTIME_LOCKED_GLOBALS,
  'self',
  'globalThis',
  'location'
])].filter((name) => name !== 'eval');

function now() {
  if (intrinsicPerformance && intrinsicPerformance.now) {
    return intrinsicPerformance.now();
  }
  return IntrinsicDate ? IntrinsicDate.now() : 0;
}

function ownDescriptor(target, name) {
  try {
    return IntrinsicObject.getOwnPropertyDescriptor(target, name);
  } catch {
    return undefined;
  }
}

function hideOwnProperty(target, name) {
  const existing = ownDescriptor(target, name);
  try {
    IntrinsicObject.defineProperty(target, name, {
      value: undefined,
      writable: false,
      configurable: false
    });
    return;
  } catch {
    // Some platform properties cannot be redefined. Writable ones are still cleared below.
  }
  if (existing && 'value' in existing && existing.writable) {
    try {
      target[name] = undefined;
    } catch {
      // Verification below decides whether this worker is safe enough to use.
    }
  }
}

function hideCapability(name) {
  if (!globalRef) {
    return;
  }
  hideOwnProperty(globalRef, name);
  let current = IntrinsicObject.getPrototypeOf(globalRef);
  while (current) {
    if (IntrinsicObject.hasOwn(current, name)) {
      hideOwnProperty(current, name);
    }
    current = IntrinsicObject.getPrototypeOf(current);
  }
}

function capabilityHidden(name) {
  if (!globalRef) {
    return false;
  }
  let current = globalRef;
  while (current) {
    const descriptor = ownDescriptor(current, name);
    if (descriptor) {
      if ('value' in descriptor && descriptor.value !== undefined) {
        return false;
      }
      if (!('value' in descriptor) && (descriptor.get || descriptor.set)) {
        return false;
      }
    }
    current = IntrinsicObject.getPrototypeOf(current);
  }
  return true;
}

function hideMathRandom() {
  if (typeof Math === 'undefined') {
    return;
  }
  try {
    IntrinsicObject.defineProperty(Math, 'random', {
      value: undefined,
      writable: false,
      configurable: false
    });
  } catch {
    try {
      Math.random = undefined;
    } catch {
      // Verification below decides whether this worker is safe enough to use.
    }
  }
}

function hardenWorkerSandbox() {
  const failures = [];
  for (const name of RUNTIME_LOCKED_GLOBALS) {
    hideCapability(name);
    if (!capabilityHidden(name)) {
      failures.push(name);
    }
  }
  hideMathRandom();
  if (typeof Math !== 'undefined' && Math.random !== undefined) {
    failures.push('Math.random');
  }
  return {
    ok: failures.length === 0,
    failures
  };
}

let preparedSandbox = null;

function prepareWorkerSandbox() {
  if (!preparedSandbox) {
    try {
      preparedSandbox = hardenWorkerSandbox();
    } catch (error) {
      preparedSandbox = {
        ok: false,
        failures: [`sandbox initialization: ${error && error.message ? error.message : String(error)}`]
      };
    }
  }
  return preparedSandbox;
}

function postHostMessage(message) {
  if (hostPostMessage) {
    hostPostMessage(message);
  }
}

export function deepEqual(actual, expected) {
  if (IntrinsicObject.is(actual, expected)) {
    return true;
  }
  if (typeof actual !== typeof expected) {
    return false;
  }
  if (actual === null || expected === null) {
    return actual === expected;
  }
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) {
      return false;
    }
    return actual.every((item, index) => deepEqual(item, expected[index]));
  }
  if (typeof actual === 'object') {
    const actualKeys = IntrinsicObject.keys(actual).sort();
    const expectedKeys = IntrinsicObject.keys(expected).sort();
    if (!deepEqual(actualKeys, expectedKeys)) {
      return false;
    }
    return actualKeys.every((key) => deepEqual(actual[key], expected[key]));
  }
  return false;
}

export function assertionPassed(actual, expected, operator) {
  if (operator === '==') {
    return IntrinsicObject.is(actual, expected) || actual === expected;
  }
  if (operator === '!=') {
    return !(IntrinsicObject.is(actual, expected) || actual === expected);
  }
  if (operator === '~=') {
    return deepEqual(actual, expected);
  }
  throw new Error(`unknown assertion operator ${operator}`);
}

export function safeValue(value, depth = 0, seen = new Set()) {
  if (value === undefined) {
    return { type: 'undefined' };
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return { type: 'number', value: String(value) };
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'function') {
    return { type: 'function', name: value.name || 'anonymous' };
  }
  if (seen.has(value)) {
    return { type: 'circular' };
  }
  if (depth > 4) {
    return { type: 'truncated' };
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => safeValue(item, depth + 1, seen));
  }
  if (typeof value === 'object') {
    const output = {};
    for (const key of IntrinsicObject.keys(value).sort()) {
      output[key] = safeValue(value[key], depth + 1, seen);
    }
    return output;
  }
  return String(value);
}

function errorPayload(error) {
  return {
    name: error && error.name ? error.name : 'Error',
    message: error && error.message ? error.message : String(error)
  };
}

function buildApiSource(executableSource, functionNames) {
  const entries = functionNames.map((name) => `${JSON.stringify(name)}: ${name}`).join(', ');
  return `"use strict";\n${executableSource}\n;return {${entries}};\n`;
}

function invalidSandboxResult(job, sandbox) {
  return {
    jobId: job.jobId,
    durationMs: 0,
    status: 'invalid',
    error: {
      name: 'WorkerSandboxError',
      message: `worker sandbox lockdown failed for ${sandbox.failures.join(', ')}`
    },
    tests: []
  };
}

export function executeTestSuite(job) {
  const started = now();
  const functionNames = Array.isArray(job.functionNames) ? job.functionNames : [];
  const executableSource = job.executableSource ?? job.source;
  const hits = new Set();
  const hit = (line) => {
    hits.add(Number(line));
  };

  const finish = (payload) => ({
    jobId: job.jobId,
    durationMs: now() - started,
    ...payload
  });

  if (typeof executableSource !== 'string' || functionNames.length === 0) {
    return finish({
      status: 'invalid',
      error: { name: 'InvalidJob', message: 'worker job needs source and at least one function name' },
      tests: []
    });
  }

  let api;
  try {
    const parameterNames = ['__ml_hit', ...SHADOW_PARAMETER_NAMES];
    const parameterValues = [hit, ...SHADOW_PARAMETER_NAMES.map(() => undefined)];
    const factory = new IntrinsicFunction(...parameterNames, buildApiSource(executableSource, functionNames));
    api = factory(...parameterValues);
  } catch (error) {
    return finish({
      status: 'invalid',
      error: errorPayload(error),
      tests: []
    });
  }

  const testResults = [];
  let firstFailure = null;
  for (const testCase of job.tests || []) {
    const caseStarted = now();
    let actual;
    let passed = false;
    let error = null;
    try {
      const fn = api[testCase.functionName];
      if (typeof fn !== 'function') {
        throw new Error(`function "${testCase.functionName}" was not declared at top level`);
      }
      actual = fn(...testCase.args);
      if (actual && typeof actual.then === 'function') {
        throw new Error('the function returned a promise, but this workbench is synchronous');
      }
      passed = assertionPassed(actual, testCase.expected, testCase.operator);
    } catch (caught) {
      error = errorPayload(caught);
      passed = false;
    }
    const result = {
      id: testCase.id,
      name: testCase.name,
      functionName: testCase.functionName,
      passed,
      actual: safeValue(actual),
      expected: testCase.expected,
      operator: testCase.operator,
      error,
      durationMs: now() - caseStarted
    };
    testResults.push(result);
    if (!passed && !firstFailure) {
      firstFailure = result;
    }
  }

  const coverage = Array.isArray(job.lineMap)
    ? {
        hitLines: [...hits].filter((line) => job.lineMap.includes(line)).sort((a, b) => a - b),
        totalLines: job.lineMap.length
      }
    : null;

  return finish({
    status: 'completed',
    passed: firstFailure === null,
    tests: testResults,
    firstFailure,
    coverage
  });
}

function answerBrowserJob(event, sandbox) {
  postHostMessage({ type: 'mutantlab-job-started', jobId: event.data.jobId });
  const result = sandbox.ok ? executeTestSuite(event.data) : invalidSandboxResult(event.data, sandbox);
  postHostMessage(result);
}

function installNodeListener() {
  return import('node:worker_threads').then(({ parentPort }) => {
    if (!parentPort) {
      return;
    }
    const sandbox = prepareWorkerSandbox();
    parentPort.on('message', (job) => {
      parentPort.postMessage({ type: 'mutantlab-job-started', jobId: job.jobId });
      parentPort.postMessage(sandbox.ok ? executeTestSuite(job) : invalidSandboxResult(job, sandbox));
    });
    parentPort.postMessage({ type: 'mutantlab-worker-ready' });
  });
}

const runningInNodeWorker = typeof process !== 'undefined' &&
  Boolean(process.versions && process.versions.node) &&
  typeof self === 'undefined';

if (runningInNodeWorker) {
  installNodeListener();
} else if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  const sandbox = prepareWorkerSandbox();
  self.onmessage = (event) => answerBrowserJob(event, sandbox);
  postHostMessage({ type: 'mutantlab-worker-ready' });
}
