import { RUNTIME_LOCKED_GLOBALS } from './blocked-globals.mjs';

const IntrinsicObject = Object;
const IntrinsicFunction = Function;
const IntrinsicArray = Array;
const IntrinsicNumber = Number;
const IntrinsicSet = Set;
const IntrinsicString = String;
const IntrinsicError = Error;
const IntrinsicTypeError = TypeError;
const IntrinsicMath = Math;
const intrinsicPerformance = typeof performance !== 'undefined' ? performance : null;
const IntrinsicDate = typeof Date !== 'undefined' ? Date : null;
const intrinsicCall = IntrinsicFunction.prototype.call;
const bindIntrinsic = (method) => intrinsicCall.bind(method);
const intrinsicObjectIs = IntrinsicObject.is;
const intrinsicObjectKeys = IntrinsicObject.keys;
const intrinsicObjectGetPrototypeOf = IntrinsicObject.getPrototypeOf;
const intrinsicObjectGetOwnPropertyDescriptor = IntrinsicObject.getOwnPropertyDescriptor;
const intrinsicObjectDefineProperty = IntrinsicObject.defineProperty;
const intrinsicObjectCreate = IntrinsicObject.create;
const intrinsicObjectHasOwn = bindIntrinsic(IntrinsicObject.prototype.hasOwnProperty);
const intrinsicArrayIsArray = IntrinsicArray.isArray;
const intrinsicArraySort = bindIntrinsic(IntrinsicArray.prototype.sort);
const intrinsicArrayJoin = bindIntrinsic(IntrinsicArray.prototype.join);
const intrinsicArrayIncludes = bindIntrinsic(IntrinsicArray.prototype.includes);
const intrinsicFunctionApply = bindIntrinsic(IntrinsicFunction.prototype.apply);
const intrinsicNumberIsFinite = IntrinsicNumber.isFinite;
const intrinsicNumberIsInteger = IntrinsicNumber.isInteger;
const intrinsicSetAdd = bindIntrinsic(IntrinsicSet.prototype.add);
const intrinsicSetHas = bindIntrinsic(IntrinsicSet.prototype.has);
const intrinsicMathAbs = IntrinsicMath.abs;
const intrinsicJsonStringify = JSON.stringify;
const intrinsicPerformanceNow = intrinsicPerformance && typeof intrinsicPerformance.now === 'function'
  ? intrinsicPerformance.now.bind(intrinsicPerformance)
  : null;
const intrinsicDateNow = IntrinsicDate && typeof IntrinsicDate.now === 'function' ? IntrinsicDate.now : null;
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
const BROWSER_JOB_TIME_CAPABILITIES = ['onmessage'];
const BROWSER_STARTUP_CAPABILITIES = RUNTIME_LOCKED_GLOBALS.filter((name) => !BROWSER_JOB_TIME_CAPABILITIES.includes(name));

function now() {
  if (intrinsicPerformanceNow) {
    return intrinsicPerformanceNow();
  }
  return intrinsicDateNow ? intrinsicDateNow() : 0;
}

function ownDescriptor(target, name) {
  try {
    return intrinsicObjectGetOwnPropertyDescriptor(target, name);
  } catch {
    return undefined;
  }
}

function createNullPrototypeDescriptor() {
  return intrinsicObjectCreate(null);
}

function defineDataProperty(target, name, value) {
  const descriptor = createNullPrototypeDescriptor();
  descriptor.value = value;
  descriptor.writable = true;
  descriptor.enumerable = true;
  descriptor.configurable = true;
  intrinsicObjectDefineProperty(target, name, descriptor);
}

function ownArrayPush(target, value) {
  const length = target.length;
  defineDataProperty(target, length, value);
  return length + 1;
}

function copyDataObject(source) {
  const output = {};
  const keys = intrinsicObjectKeys(source);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    defineDataProperty(output, key, source[key]);
  }
  return output;
}

function resultMessageWithNonce(result, nonce) {
  const output = copyDataObject(result);
  defineDataProperty(output, 'nonce', nonce);
  return output;
}

function hideOwnProperty(target, name) {
  const existing = ownDescriptor(target, name);
  try {
    const descriptor = createNullPrototypeDescriptor();
    descriptor.value = undefined;
    descriptor.writable = false;
    descriptor.configurable = false;
    intrinsicObjectDefineProperty(target, name, descriptor);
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
  let current = intrinsicObjectGetPrototypeOf(globalRef);
  while (current) {
    if (intrinsicObjectHasOwn(current, name)) {
      hideOwnProperty(current, name);
    }
    current = intrinsicObjectGetPrototypeOf(current);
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
    current = intrinsicObjectGetPrototypeOf(current);
  }
  return true;
}

function hideMathRandom() {
  if (typeof IntrinsicMath === 'undefined') {
    return;
  }
  try {
    const descriptor = createNullPrototypeDescriptor();
    descriptor.value = undefined;
    descriptor.writable = false;
    descriptor.configurable = false;
    intrinsicObjectDefineProperty(IntrinsicMath, 'random', descriptor);
  } catch {
    try {
      IntrinsicMath.random = undefined;
    } catch {
      // Verification below decides whether this worker is safe enough to use.
    }
  }
}

function hardenCapabilities(capabilityNames) {
  const failures = [];
  for (let index = 0; index < capabilityNames.length; index += 1) {
    const name = capabilityNames[index];
    hideCapability(name);
    if (!capabilityHidden(name)) {
      ownArrayPush(failures, name);
    }
  }
  return failures;
}

function hardenWorkerSandbox(capabilityNames = RUNTIME_LOCKED_GLOBALS) {
  const failures = hardenCapabilities(capabilityNames);
  hideMathRandom();
  if (typeof IntrinsicMath !== 'undefined' && IntrinsicMath.random !== undefined) {
    ownArrayPush(failures, 'Math.random');
  }
  return {
    ok: failures.length === 0,
    failures
  };
}

function hardenJobTimeCapabilities(capabilityNames) {
  const failures = hardenCapabilities(capabilityNames);
  return {
    ok: failures.length === 0,
    failures
  };
}

let preparedSandbox = null;

function prepareWorkerSandbox(capabilityNames = RUNTIME_LOCKED_GLOBALS) {
  if (!preparedSandbox) {
    try {
      preparedSandbox = hardenWorkerSandbox(capabilityNames);
    } catch (error) {
      preparedSandbox = {
        ok: false,
        failures: [`sandbox initialization: ${error && error.message ? error.message : IntrinsicString(error)}`]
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

function sortedOwnKeys(value) {
  const keys = intrinsicObjectKeys(value);
  intrinsicArraySort(keys);
  return keys;
}

export function deepEqual(actual, expected) {
  if (intrinsicObjectIs(actual, expected)) {
    return true;
  }
  if (typeof actual !== typeof expected) {
    return false;
  }
  if (actual === null || expected === null) {
    return actual === expected;
  }
  const actualIsArray = intrinsicArrayIsArray(actual);
  const expectedIsArray = intrinsicArrayIsArray(expected);
  if (actualIsArray || expectedIsArray) {
    if (!actualIsArray || !expectedIsArray || actual.length !== expected.length) {
      return false;
    }
    if (
      intrinsicObjectGetPrototypeOf(actual) !== IntrinsicArray.prototype ||
      intrinsicObjectGetPrototypeOf(expected) !== IntrinsicArray.prototype
    ) {
      return false;
    }
    for (let index = 0; index < actual.length; index += 1) {
      if (!intrinsicObjectHasOwn(actual, index) || !intrinsicObjectHasOwn(expected, index)) {
        return false;
      }
      if (!deepEqual(actual[index], expected[index])) {
        return false;
      }
    }
    return true;
  }
  if (typeof actual === 'object') {
    const actualKeys = sortedOwnKeys(actual);
    const expectedKeys = sortedOwnKeys(expected);
    if (!deepEqual(actualKeys, expectedKeys)) {
      return false;
    }
    for (let index = 0; index < actualKeys.length; index += 1) {
      const key = actualKeys[index];
      if (!deepEqual(actual[key], expected[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export function assertionPassed(actual, expected, operator) {
  if (operator === '==') {
    return intrinsicObjectIs(actual, expected) || actual === expected;
  }
  if (operator === '!=') {
    return !(intrinsicObjectIs(actual, expected) || actual === expected);
  }
  if (operator === '~=') {
    return deepEqual(actual, expected);
  }
  throw new IntrinsicTypeError(`unknown assertion operator ${operator}`);
}

export function safeValue(value, depth = 0, seen = null) {
  const seenSet = seen || new IntrinsicSet();
  if (value === undefined) {
    return { type: 'undefined' };
  }
  if (typeof value === 'number' && !intrinsicNumberIsFinite(value)) {
    return { type: 'number', value: IntrinsicString(value) };
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'function') {
    return { type: 'function', name: value.name || 'anonymous' };
  }
  if (intrinsicSetHas(seenSet, value)) {
    return { type: 'circular' };
  }
  if (depth > 4) {
    return { type: 'truncated' };
  }
  intrinsicSetAdd(seenSet, value);
  if (intrinsicArrayIsArray(value)) {
    const output = [];
    for (let index = 0; index < value.length; index += 1) {
      ownArrayPush(output, safeValue(value[index], depth + 1, seenSet));
    }
    return output;
  }
  if (typeof value === 'object') {
    const output = {};
    const keys = sortedOwnKeys(value);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      defineDataProperty(output, key, safeValue(value[key], depth + 1, seenSet));
    }
    return output;
  }
  return IntrinsicString(value);
}

function errorPayload(error) {
  return {
    name: error && error.name ? error.name : 'Error',
    message: error && error.message ? error.message : IntrinsicString(error)
  };
}

function buildApiSource(executableSource, functionNames) {
  const entries = [];
  for (let index = 0; index < functionNames.length; index += 1) {
    const name = functionNames[index];
    ownArrayPush(entries, `${intrinsicJsonStringify(name)}: ${name}`);
  }
  return `"use strict";\n${executableSource}\n;return {${intrinsicArrayJoin(entries, ', ')}};\n`;
}

function invalidSandboxResult(job, sandbox) {
  return {
    jobId: job.jobId,
    durationMs: 0,
    status: 'invalid',
    error: {
      name: 'WorkerSandboxError',
      message: `worker sandbox lockdown failed for ${intrinsicArrayJoin(sandbox.failures, ', ')}`
    },
    tests: []
  };
}

export function executeTestSuite(job) {
  const started = now();
  const functionNames = intrinsicArrayIsArray(job.functionNames) ? job.functionNames : [];
  const executableSource = job.executableSource ?? job.source;
  const hits = new IntrinsicSet();
  const hitLines = [];
  const hit = (line) => {
    const numericLine = IntrinsicNumber(line);
    if (!intrinsicNumberIsInteger(numericLine)) {
      return;
    }
    if (!intrinsicSetHas(hits, numericLine)) {
      intrinsicSetAdd(hits, numericLine);
      ownArrayPush(hitLines, numericLine);
    }
  };

  const finish = (payload) => {
    const output = copyDataObject({
      jobId: job.jobId,
      durationMs: now() - started
    });
    const keys = intrinsicObjectKeys(payload);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      defineDataProperty(output, key, payload[key]);
    }
    return output;
  };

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
    const parameterValues = [hit];
    for (let index = 0; index < SHADOW_PARAMETER_NAMES.length; index += 1) {
      ownArrayPush(parameterValues, undefined);
    }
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
  const testCases = intrinsicArrayIsArray(job.tests) ? job.tests : [];
  for (let testIndex = 0; testIndex < testCases.length; testIndex += 1) {
    const testCase = testCases[testIndex];
    const caseStarted = now();
    let actual;
    let passed = false;
    let error = null;
    try {
      const fn = api[testCase.functionName];
      if (typeof fn !== 'function') {
        throw new IntrinsicError(`function "${testCase.functionName}" was not declared at top level`);
      }
      const args = intrinsicArrayIsArray(testCase.args) ? testCase.args : [];
      actual = intrinsicFunctionApply(fn, undefined, args);
      if (actual && typeof actual.then === 'function') {
        throw new IntrinsicError('the function returned a promise, but this workbench is synchronous');
      }
      passed = assertionPassed(actual, testCase.expected, testCase.operator);
    } catch (caught) {
      error = errorPayload(caught);
      passed = false;
    }
    const result = copyDataObject({
      id: testCase.id,
      name: testCase.name,
      functionName: testCase.functionName,
      passed,
      actual: safeValue(actual),
      expected: testCase.expected,
      operator: testCase.operator,
      error,
      durationMs: now() - caseStarted
    });
    ownArrayPush(testResults, result);
    if (!passed && !firstFailure) {
      firstFailure = result;
    }
  }

  let coverage = null;
  if (intrinsicArrayIsArray(job.lineMap)) {
    const filteredHitLines = [];
    for (let index = 0; index < hitLines.length; index += 1) {
      const line = hitLines[index];
      if (intrinsicArrayIncludes(job.lineMap, line)) {
        ownArrayPush(filteredHitLines, line);
      }
    }
    intrinsicArraySort(filteredHitLines, (a, b) => a - b);
    coverage = copyDataObject({
      hitLines: filteredHitLines,
      totalLines: job.lineMap.length
    });
  }

  return finish({
    status: 'completed',
    passed: firstFailure === null,
    tests: testResults,
    firstFailure,
    coverage
  });
}

export function detachBrowserMessageHandler(target = typeof self !== 'undefined' ? self : null) {
  if (!target) {
    return { ok: true, error: null };
  }
  try {
    target.onmessage = null;
  } catch (error) {
    return { ok: false, error: errorPayload(error) };
  }
  if (target.onmessage !== null && target.onmessage !== undefined) {
    return {
      ok: false,
      error: {
        name: 'WorkerSandboxError',
        message: 'worker message handler could not be cleared'
      }
    };
  }
  return { ok: true, error: null };
}

function appendFailures(target, source) {
  for (let index = 0; index < source.length; index += 1) {
    ownArrayPush(target, source[index]);
  }
}

function answerBrowserJob(event, sandbox) {
  const detachResult = detachBrowserMessageHandler();
  const jobTimeSandbox = hardenJobTimeCapabilities(BROWSER_JOB_TIME_CAPABILITIES);
  const failures = [];
  appendFailures(failures, sandbox.failures);
  appendFailures(failures, jobTimeSandbox.failures);
  if (!detachResult.ok) {
    ownArrayPush(failures, `onmessage detach: ${detachResult.error.message}`);
  }
  const effectiveSandbox = {
    ok: sandbox.ok && jobTimeSandbox.ok && detachResult.ok,
    failures
  };
  const nonce = event.data && typeof event.data.nonce === 'string' ? event.data.nonce : undefined;
  postHostMessage(copyDataObject({ type: 'mutantlab-job-started', jobId: event.data.jobId, nonce }));
  const result = effectiveSandbox.ok ? executeTestSuite(event.data) : invalidSandboxResult(event.data, effectiveSandbox);
  postHostMessage(resultMessageWithNonce(result, nonce));
}

function installNodeListener() {
  return import('node:worker_threads').then(({ parentPort }) => {
    if (!parentPort) {
      return;
    }
    const sandbox = prepareWorkerSandbox();
    parentPort.on('message', (job) => {
      const nonce = job && typeof job.nonce === 'string' ? job.nonce : undefined;
      parentPort.postMessage(copyDataObject({ type: 'mutantlab-job-started', jobId: job.jobId, nonce }));
      const result = sandbox.ok ? executeTestSuite(job) : invalidSandboxResult(job, sandbox);
      parentPort.postMessage(resultMessageWithNonce(result, nonce));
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
  const sandbox = prepareWorkerSandbox(BROWSER_STARTUP_CAPABILITIES);
  self.onmessage = (event) => answerBrowserJob(event, sandbox);
  postHostMessage({ type: 'mutantlab-worker-ready' });
}
