import { parse } from '../vendor/acorn/acorn.mjs';
import { walk } from './parser.mjs';

function addInsertion(insertions, position, text, line, kind) {
  insertions.push({ position, text, line, kind });
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function coverageMarkerLine(statement) {
  if (!statement || statement.type !== 'ExpressionStatement') {
    return null;
  }
  const expression = statement.expression;
  if (
    !expression ||
    expression.type !== 'CallExpression' ||
    expression.callee.type !== 'Identifier' ||
    expression.callee.name !== '__ml_hit' ||
    expression.arguments.length !== 1 ||
    expression.arguments[0].type !== 'Literal' ||
    typeof expression.arguments[0].value !== 'number'
  ) {
    return null;
  }
  return expression.arguments[0].value;
}

function addStatementInsertions(insertions, statements) {
  let wrappedStatementLine = null;
  for (const statement of statements) {
    const markerLine = coverageMarkerLine(statement);
    if (markerLine !== null) {
      wrappedStatementLine = markerLine;
      continue;
    }
    if (wrappedStatementLine !== null && statement.loc.start.line === wrappedStatementLine) {
      wrappedStatementLine = null;
      continue;
    }
    wrappedStatementLine = null;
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
      addStatementInsertions(insertions, node.body);
    }

    if (node.type === 'SwitchCase') {
      addStatementInsertions(insertions, node.consequent);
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

function collectUnbracedBodyEdits(ast) {
  const edits = [];
  const addBody = (statement) => {
    if (statement && statement.type !== 'BlockStatement') {
      edits.push({
        start: statement.start,
        end: statement.end,
        line: statement.loc.start.line,
        children: []
      });
    }
  };

  walk(ast, (node) => {
    if (node.type === 'IfStatement') {
      addBody(node.consequent);
      addBody(node.alternate);
    }
    if (
      node.type === 'ForStatement' ||
      node.type === 'ForInStatement' ||
      node.type === 'ForOfStatement' ||
      node.type === 'WhileStatement' ||
      node.type === 'DoWhileStatement'
    ) {
      addBody(node.body);
    }
  });
  return edits;
}

function buildEditTree(edits) {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const roots = [];
  const stack = [];
  for (const edit of sorted) {
    while (stack.length > 0 && edit.start >= stack[stack.length - 1].end) {
      stack.pop();
    }
    if (stack.length > 0 && edit.end <= stack[stack.length - 1].end) {
      stack[stack.length - 1].children.push(edit);
    } else {
      if (stack.length > 0 && edit.start < stack[stack.length - 1].end) {
        throw new Error('coverage edits overlap');
      }
      roots.push(edit);
    }
    stack.push(edit);
  }
  return roots;
}

function applyUnbracedBodyWraps(source, edits) {
  const roots = buildEditTree(edits);
  const renderRange = (nodes, start, end) => {
    let output = '';
    let cursor = start;
    for (const node of nodes) {
      output += source.slice(cursor, node.start);
      output += `{__ml_hit(${node.line});${renderRange(node.children, node.start, node.end)}}`;
      cursor = node.end;
    }
    output += source.slice(cursor, end);
    return output;
  };
  return renderRange(roots, 0, source.length);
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
  const wrapEdits = collectUnbracedBodyEdits(ast);
  const wrappedSource = wrapEdits.length > 0 ? applyUnbracedBodyWraps(source, wrapEdits) : source;
  const wrappedAst = wrapEdits.length > 0
    ? parse(wrappedSource, {
        ecmaVersion: 2022,
        sourceType: 'script',
        locations: true,
        ranges: true,
        allowHashBang: false,
        strict: true
      })
    : ast;
  const insertions = collectCoverageInsertions(wrappedAst);
  const instrumentedSource = applyInsertions(wrappedSource, insertions);
  const lineMap = [...new Set([
    ...insertions.map((insertion) => insertion.line),
    ...wrapEdits.map((edit) => edit.line)
  ])].sort((a, b) => a - b);
  return {
    instrumentedSource,
    lineMap,
    insertionCount: insertions.length
  };
}
