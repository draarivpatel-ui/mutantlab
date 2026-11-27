import { parseSource } from './parser.mjs';
import { parseTestDsl } from './testdsl.mjs';
import { instrumentSource } from './instrumentation.mjs';
import { generateMutants, DEFAULT_MUTANT_CAP } from './mutator.mjs';

export class WorkbenchError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'WorkbenchError';
    this.details = details;
  }
}

export function validateCrossReferences(parsed, tests) {
  const errors = [];
  const sourceFunctions = new Set(parsed.functionNames);
  const dslFunctions = new Set(tests.functions.map((fn) => fn.name));

  for (const fn of tests.functions) {
    if (!sourceFunctions.has(fn.name)) {
      errors.push(`test signature "${fn.name}" does not exist in the source`);
    }
  }
  for (const testCase of tests.cases) {
    if (!dslFunctions.has(testCase.functionName)) {
      errors.push(`case "${testCase.name}" calls "${testCase.functionName}" without a matching DSL function signature`);
    }
    if (!sourceFunctions.has(testCase.functionName)) {
      errors.push(`case "${testCase.name}" calls "${testCase.functionName}", which is not a top-level source function`);
    }
  }
  return errors;
}

export function prepareWorkbench(sourceText, testText, options = {}) {
  const parsed = parseSource(sourceText, options);
  const tests = parseTestDsl(testText, options);
  const referenceErrors = validateCrossReferences(parsed, tests);
  if (referenceErrors.length > 0) {
    throw new WorkbenchError(referenceErrors.join('; '), referenceErrors.map((message) => ({ message })));
  }
  const instrumentation = instrumentSource(parsed.source, parsed.ast);
  const mutantSet = generateMutants(parsed.source, {
    parsed,
    cap: options.mutantCap ?? DEFAULT_MUTANT_CAP
  });
  const warnings = [];
  if (mutantSet.count === 0) {
    warnings.push('no mutation points were found in the current source subset');
  }
  if (mutantSet.cappedCount > 0) {
    warnings.push(`${mutantSet.cappedCount} mutants were omitted by the ${mutantSet.cap} mutant cap`);
  }
  return {
    parsed,
    tests,
    instrumentation,
    mutantSet,
    warnings
  };
}
