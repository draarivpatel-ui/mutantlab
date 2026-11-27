import { walk } from './parser.mjs';

function addInsertion(insertions, position, text, line, kind) {
  insertions.push({ position, text, line, kind });
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function collectCoverageInsertions(ast) {
  const insertions = [];

  walk(ast, (node) => {
    if (
      (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') &&
      node.body && node.body.type === 'BlockStatement'
    ) {
      addInsertion(
        insertions,
        node.body.start + 1,
        `__ml_hit(${node.loc.start.line});`,
        node.loc.start.line,
        'function-entry'
      );
    }

    if (node.type === 'Program' || node.type === 'BlockStatement') {
      for (const statement of node.body) {
        if (statement.type === 'FunctionDeclaration') {
          continue;
        }
        addInsertion(
          insertions,
          statement.start,
          `__ml_hit(${statement.loc.start.line});`,
          statement.loc.start.line,
          'statement'
        );
      }
    }

    if (node.type === 'SwitchCase') {
      for (const statement of node.consequent) {
        if (statement.type === 'FunctionDeclaration') {
          continue;
        }
        addInsertion(
          insertions,
          statement.start,
          `__ml_hit(${statement.loc.start.line});`,
          statement.loc.start.line,
          'statement'
        );
      }
    }
  });

  insertions.sort((a, b) => {
    if (a.position !== b.position) {
      return a.position - b.position;
    }
    if (a.line !== b.line) {
      return a.line - b.line;
    }
    return compareText(a.kind, b.kind);
  });
  return insertions;
}

export function applyInsertions(source, insertions) {
  let output = source;
  const ordered = [...insertions].sort((a, b) => {
    if (a.position !== b.position) {
      return b.position - a.position;
    }
    if (a.line !== b.line) {
      return b.line - a.line;
    }
    return compareText(b.kind, a.kind);
  });
  let lastPosition = Infinity;
  for (const insertion of ordered) {
    if (insertion.position > lastPosition) {
      throw new Error('coverage insertions overlap');
    }
    output = output.slice(0, insertion.position) + insertion.text + output.slice(insertion.position);
    lastPosition = insertion.position;
  }
  return output;
}

export function instrumentSource(source, ast) {
  const insertions = collectCoverageInsertions(ast);
  const instrumentedSource = applyInsertions(source, insertions);
  const lineMap = [...new Set(insertions.map((insertion) => insertion.line))].sort((a, b) => a - b);
  return {
    instrumentedSource,
    lineMap,
    insertionCount: insertions.length
  };
}
