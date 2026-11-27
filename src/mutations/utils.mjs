export function locateOperator(source, node) {
  if (!node.left || !node.right) {
    return null;
  }
  const between = source.slice(node.left.end, node.right.start);
  const operatorIndex = between.indexOf(node.operator);
  if (operatorIndex === -1) {
    return null;
  }
  const start = node.left.end + operatorIndex;
  return {
    start,
    end: start + node.operator.length,
    operator: node.operator
  };
}

export function enclosingFunction(ancestors) {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const node = ancestors[index];
    if (node.type === 'FunctionDeclaration' && node.id) {
      return {
        name: node.id.name,
        params: node.params.filter((param) => param.type === 'Identifier').map((param) => param.name),
        line: node.loc.start.line
      };
    }
  }
  return null;
}

export function staticKind(node) {
  if (!node) {
    return 'unknown';
  }
  if (node.type === 'Identifier') {
    return 'identifier';
  }
  if (node.type === 'Literal') {
    if (node.value === null) {
      return 'null';
    }
    return typeof node.value;
  }
  if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+') && node.argument.type === 'Literal' && typeof node.argument.value === 'number') {
    return 'number';
  }
  if (node.type === 'ArrayExpression') {
    return 'array';
  }
  if (node.type === 'ObjectExpression') {
    return 'object';
  }
  return 'unknown';
}

export function isSimpleStaticArgument(node) {
  return staticKind(node) !== 'unknown';
}

export function expressionLocation(node) {
  return {
    line: node.loc.start.line,
    column: node.loc.start.column + 1
  };
}

export function candidateBase(node, edits, original, replacement, description, metadata, ancestors) {
  const location = expressionLocation(node);
  return {
    edits,
    line: location.line,
    column: location.column,
    original,
    replacement,
    description,
    metadata: {
      ...metadata,
      function: enclosingFunction(ancestors)
    }
  };
}
