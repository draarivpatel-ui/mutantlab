export function equivalenceHintFor(mutant, outcome) {
  if (outcome !== 'survived') {
    return {
      level: 'not-applicable',
      text: 'Equivalence is only assessed for surviving mutants.'
    };
  }
  const kind = mutant.metadata ? mutant.metadata.mutationKind : '';
  if (kind === 'arguments') {
    return {
      level: 'possible',
      text: 'The swap may be equivalent if the two arguments are commutative in this function. Check the parameter order before calling it equivalent.'
    };
  }
  if (kind === 'boundary') {
    return {
      level: 'unlikely',
      text: 'Boundary mutations are rarely equivalent because an exact equality input usually separates them.'
    };
  }
  if (kind === 'literal') {
    return {
      level: 'unlikely',
      text: 'Literal mutations are rarely equivalent unless the changed value is outside the input domain.'
    };
  }
  return {
    level: 'unknown',
    text: 'The mutant agrees with the original on the current tests, but that is evidence of missing coverage rather than proof of equivalence.'
  };
}

export function classifyMutantRun(mutant, rawResult) {
  if (!rawResult) {
    return {
      outcome: 'invalid',
      reason: 'worker returned no structured result',
      firstFailure: null,
      durationMs: 0,
      equivalenceHint: equivalenceHintFor(mutant, 'invalid')
    };
  }

  if (rawResult.status === 'timeout') {
    return {
      outcome: 'timeout',
      reason: `worker did not finish within ${rawResult.timeoutMs} ms`,
      firstFailure: null,
      durationMs: rawResult.durationMs,
      equivalenceHint: equivalenceHintFor(mutant, 'timeout')
    };
  }

  if (rawResult.status === 'cancelled') {
    return {
      outcome: 'cancelled',
      reason: 'run was cancelled before this mutant completed',
      firstFailure: null,
      durationMs: rawResult.durationMs || 0,
      equivalenceHint: equivalenceHintFor(mutant, 'cancelled')
    };
  }

  if (rawResult.status !== 'completed') {
    return {
      outcome: 'invalid',
      reason: rawResult.error ? `${rawResult.error.name}: ${rawResult.error.message}` : 'mutant could not be executed',
      firstFailure: null,
      durationMs: rawResult.durationMs || 0,
      equivalenceHint: equivalenceHintFor(mutant, 'invalid')
    };
  }

  if (rawResult.passed) {
    return {
      outcome: 'survived',
      reason: 'all tests passed against the mutant',
      firstFailure: null,
      durationMs: rawResult.durationMs,
      equivalenceHint: equivalenceHintFor(mutant, 'survived')
    };
  }

  return {
    outcome: 'killed',
    reason: rawResult.firstFailure
      ? `test "${rawResult.firstFailure.name}" detected the behavior change`
      : 'at least one test failed',
    firstFailure: rawResult.firstFailure || null,
    durationMs: rawResult.durationMs,
    equivalenceHint: equivalenceHintFor(mutant, 'killed')
  };
}

export function countOutcomes(results) {
  const counts = {
    killed: 0,
    survived: 0,
    timeout: 0,
    invalid: 0,
    cancelled: 0
  };
  for (const result of results) {
    if (Object.hasOwn(counts, result.outcome)) {
      counts[result.outcome] += 1;
    }
  }
  return counts;
}
