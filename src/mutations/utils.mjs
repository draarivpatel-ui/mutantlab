export function locateOperator(source, node, tokens) {
  if (!node.left || !node.right || !Array.isArray(tokens)) {
    return null;
  }
  const token = tokens.find((item) => (
    item.value === node.operator &&
    item.start >= node.left.end &&
    item.end <= node.right.start
  ));
  if (!token) {
    return null;
  }
  return {
    start: token.start,
    end: token.end,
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
