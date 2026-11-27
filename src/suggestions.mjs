function formatLiteral(value) {
  if (value === undefined) {
    return 'undefined';
  }
  return JSON.stringify(value);
}

function formatArgs(args) {
  return args.map((arg) => formatLiteral(arg)).join(', ');
}

function firstTestForFunction(tests, functionName) {
  return tests.find((test) => test.functionName === functionName) || tests[0] || null;
}

function boundaryExample(mutant, tests) {
  const metadata = mutant.metadata || {};
  const numeric = metadata.numeric;
  const fn = metadata.function;
  if (!numeric || !fn || !Array.isArray(fn.params)) {
    return null;
  }
  const variableText = numeric.side === 'left' ? metadata.right : metadata.left;
  if (!/^[A-Za-z_$][\w$]*$/.test(variableText || '')) {
    return null;
  }
  const paramIndex = fn.params.indexOf(variableText);
  if (paramIndex === -1) {
    return null;
  }
  const base = firstTestForFunction(tests, fn.name);
  if (!base) {
    return null;
  }
  const args = [...base.args];
  while (args.length < fn.params.length) {
    args.push(null);
  }
  args[paramIndex] = numeric.value;
  return {
    runnableShape: false,
    text: `case "equality boundary for ${metadata.expression}": ${fn.name}(${formatArgs(args)}) == <expected original behavior>`,
    note: `This uses the exact boundary value ${numeric.value}. Replace the placeholder with the correct original output after checking the specification.`
  };
}

function genericExample(mutant, tests, suffix) {
  const fn = mutant.metadata && mutant.metadata.function;
  const base = fn ? firstTestForFunction(tests, fn.name) : tests[0];
  if (!base) {
    return null;
  }
  return {
    runnableShape: false,
    text: `case "${suffix}": ${base.functionName}(${formatArgs(base.args)}) == <expected original behavior>`,
    note: 'Start from an existing input shape, then change the input called out in the steps before filling in the correct expected value.'
  };
}

export function generateKillingTestHint(mutant, tests = []) {
  const metadata = mutant.metadata || {};
  const kind = metadata.mutationKind || 'unknown';
  const location = `line ${mutant.line}`;
  const shared = {
    mutantId: mutant.id,
    operator: mutant.operator,
    location,
    deterministic: true,
    evidence: `The mutant survived because every current test produced the same acceptance result against ${mutant.mutatedSource ? 'the mutated program' : 'the mutated program'}.`
  };

  if (kind === 'boundary') {
    const example = boundaryExample(mutant, tests) || genericExample(mutant, tests, `boundary case for ${metadata.expression || 'comparison'}`);
    return {
      ...shared,
      title: 'Test the exact comparison boundary',
      analysis: `The mutation changed ${metadata.expression || 'a comparison'} from ${metadata.operator} to ${metadata.mutatedOperator}. Inputs inside the range cannot separate those operators. Only an input that makes the operands exactly equal, or a value one step outside it, can kill this mutant.`,
      steps: [
        'Identify the two operands in the changed comparison.',
        'Choose an input that makes them exactly equal.',
        'Assert the correct original behavior for that equality case.',
        'If the domain is integer-valued, add one more input just outside the boundary.'
      ],
      example,
      confidence: example && example.text.includes('<expected') ? 'high-shape' : 'high'
    };
  }

  if (kind === 'arithmetic') {
    return {
      ...shared,
      title: 'Use asymmetric nonzero arithmetic inputs',
      analysis: `The mutation changed ${metadata.expression || 'an arithmetic expression'} from ${metadata.operator} to ${metadata.mutatedOperator}. Symmetric values, zero, one, or expectations copied from the implementation can miss that change.`,
      steps: [
        'Choose operands that are not equal to each other.',
        'Avoid zero and one unless they are the point of the test.',
        'Compute the expected value independently before writing the assertion.',
        'Include a case where operand order matters for subtraction or division.'
      ],
      example: genericExample(mutant, tests, 'arithmetic oracle check'),
      confidence: 'medium'
    };
  }

  if (kind === 'boolean') {
    return {
      ...shared,
      title: 'Exercise both truth values of the condition',
      analysis: `The mutation inverted boolean logic in ${metadata.expression || 'the program'}. A suite that only takes one path through the condition cannot detect it. Cover both the true outcome and the false outcome.`,
      steps: [
        'Write one case where the condition should be true.',
        'Write one case where the same condition should be false.',
        'Assert the full result value rather than only checking that no error occurs.'
      ],
      example: genericExample(mutant, tests, 'negative boolean path'),
      confidence: 'medium'
    };
  }

  if (kind === 'literal') {
    return {
      ...shared,
      title: 'Pin the meaning of the magic number',
      analysis: `The mutation changed numeric literal ${metadata.value} to ${metadata.mutatedValue}. The current tests never use input that makes this exact constant matter.`,
      steps: [
          'Find the business rule or boundary that owns this number.',
          'Use the number itself as an input or as part of the expected output.',
          'Use one value just below and one just above the number when it represents a threshold.'
      ],
      example: genericExample(mutant, tests, `literal boundary ${metadata.value}`),
      confidence: 'medium'
    };
  }

  if (kind === 'return') {
    return {
      ...shared,
      title: 'Assert the exact returned shape and value',
      analysis: `The mutation replaced the returned expression ${metadata.returnedExpression || ''} with ${metadata.replacement}. Weak assertions can pass when they only check truthiness, type, or absence of an exception.`,
      steps: [
        'Write the expected value independently of the implementation.',
        'Assert the exact value with == for primitives or ~= for arrays and objects.',
        'Add a case for every distinct return path in the function.'
      ],
      example: genericExample(mutant, tests, 'exact return oracle'),
      confidence: 'medium'
    };
  }

  if (kind === 'condition') {
    return {
      ...shared,
      title: 'Force the deleted branch decision both ways',
      analysis: `The mutation replaced the condition ${metadata.expression || ''} with ${metadata.replacement}. Tests that never compare both branch outcomes cannot tell whether the condition exists.`,
      steps: [
        'Create one input that makes the original condition true.',
        'Create a nearby input that makes it false.',
        'Keep every other input as stable as possible so the branch difference is visible.'
      ],
      example: genericExample(mutant, tests, 'branch decision pair'),
      confidence: 'medium'
    };
  }

  if (kind === 'arguments') {
    return {
      ...shared,
      title: 'Use asymmetric argument values',
      analysis: `The mutation swapped ${metadata.first} and ${metadata.second}. Equal or symmetric argument values make the swapped call look identical.`,
      steps: [
        'Give the two parameters visibly different values.',
        'Choose values where swapping them changes the correct answer.',
        'Name the parameter order in the test title so the intended call is reviewable.'
      ],
      example: genericExample(mutant, tests, 'argument order trap'),
      confidence: 'medium'
    };
  }

  return {
    ...shared,
    title: 'Add a direct oracle for this behavior',
    analysis: 'The mutant survived because the current tests do not distinguish the changed source from the original source.',
    steps: [
      'Read the exact diff for this mutant.',
      'Choose input that reaches the changed line.',
      'Assert the exact correct output, not a broad property.'
    ],
    example: genericExample(mutant, tests, 'direct mutation oracle'),
    confidence: 'low'
  };
}
