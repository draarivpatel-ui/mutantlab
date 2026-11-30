import { parseExpressionAt } from '../vendor/acorn/acorn.mjs';
import { sha256Hex } from './hash.mjs';
import { stableStringify } from './stable.mjs';

export const DEFAULT_MAX_CASES = 100;

export class DslFailure extends Error {
  constructor(message, line = 0) {
    super(message);
    this.name = 'DslFailure';
    this.line = line;
  }
}

function parseExpression(text, line) {
  try {
    const expression = parseExpressionAt(text, 0, {
      ecmaVersion: 2022,
      locations: true,
      ranges: true
    });
    if (expression.end !== text.length) {
      throw new Error(`unexpected trailing input at character ${expression.end + 1}`);
    }
    return expression;
  } catch (error) {
    throw new DslFailure(`line ${line}: cannot parse expression, ${error.message}`, line);
  }
}

export function literalFromAst(node, line = 0) {
  if (!node) {
    throw new DslFailure(`line ${line}: missing literal`, line);
  }
  if (node.type === 'Literal') {
    if (node.regex) {
      throw new DslFailure(`line ${line}: regular expressions are not supported in tests`, line);
    }
    if (typeof node.value === 'bigint') {
      throw new DslFailure(`line ${line}: bigint literals are not supported in tests`, line);
    }
    return node.value;
  }
  if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
    const value = literalFromAst(node.argument, line);
    if (typeof value !== 'number') {
      throw new DslFailure(`line ${line}: unary sign only applies to numbers`, line);
    }
    return node.operator === '-' ? -value : value;
  }
  if (node.type === 'ArrayExpression') {
    return node.elements.map((element) => {
      if (!element) {
        throw new DslFailure(`line ${line}: sparse arrays are not supported`, line);
      }
      return literalFromAst(element, line);
    });
  }
  if (node.type === 'ObjectExpression') {
    const output = {};
    for (const property of node.properties) {
      if (property.type !== 'Property' || property.computed) {
        throw new DslFailure(`line ${line}: object literals must use fixed keys and literal values`, line);
      }
      let key;
      if (property.key.type === 'Identifier') {
        key = property.key.name;
      } else if (property.key.type === 'Literal' && (typeof property.key.value === 'string' || typeof property.key.value === 'number')) {
        key = String(property.key.value);
      } else {
        throw new DslFailure(`line ${line}: unsupported object key`, line);
      }
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new DslFailure(`line ${line}: object key "${key}" is not allowed`, line);
      }
      output[key] = literalFromAst(property.value, line);
    }
    return output;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((quasi) => quasi.value.cooked).join('');
  }
  throw new DslFailure(`line ${line}: only literal numbers, strings, booleans, null, arrays, and objects are allowed`, line);
}

function findTopLevelOperator(text) {
  let quote = null;
  let escaped = false;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      continue;
    }
    if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      continue;
    }
    if (depth === 0) {
      for (const operator of ['==', '!=', '~=']) {
        if (text.startsWith(operator, index)) {
          return { operator, index };
        }
      }
    }
  }
  return null;
}

function parseCallExpression(text, line) {
  const expression = parseExpression(text.trim(), line);
  if (expression.type !== 'CallExpression' || expression.callee.type !== 'Identifier') {
    throw new DslFailure(`line ${line}: the left side must be a direct function call such as clampScore(70, 10)`, line);
  }
  if (expression.optional) {
    throw new DslFailure(`line ${line}: optional calls are not supported`, line);
  }
  return {
    functionName: expression.callee.name,
    args: expression.arguments.map((argument) => literalFromAst(argument, line))
  };
}

export function parseTestDsl(text, options = {}) {
  const maxCases = options.maxCases ?? DEFAULT_MAX_CASES;
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new DslFailure('tests must be a non-empty string');
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const functions = new Map();
  const cases = [];
  const names = new Set();

  lines.forEach((rawLine, zeroIndex) => {
    const lineNumber = zeroIndex + 1;
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) {
      return;
    }

    const functionMatch = line.match(/^function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)$/);
    if (functionMatch) {
      const params = functionMatch[2].trim().length === 0
        ? []
        : functionMatch[2].split(',').map((part) => part.trim());
      for (const param of params) {
        if (!/^[A-Za-z_$][\w$]*$/.test(param)) {
          throw new DslFailure(`line ${lineNumber}: invalid parameter name "${param}"`, lineNumber);
        }
      }
      if (functions.has(functionMatch[1])) {
        throw new DslFailure(`line ${lineNumber}: duplicate function signature "${functionMatch[1]}"`, lineNumber);
      }
      functions.set(functionMatch[1], { name: functionMatch[1], params, line: lineNumber });
      return;
    }

    const caseMatch = line.match(/^case\s+("(?:\\.|[^"\\])*")\s*:\s*(.+)$/);
    if (!caseMatch) {
      throw new DslFailure(`line ${lineNumber}: expected "function name(args)" or case "name": call(args) == expected`, lineNumber);
    }

    let testName;
    try {
      testName = JSON.parse(caseMatch[1]);
    } catch {
      throw new DslFailure(`line ${lineNumber}: test name string is malformed`, lineNumber);
    }
    if (!testName.trim()) {
      throw new DslFailure(`line ${lineNumber}: test name cannot be empty`, lineNumber);
    }
    if (names.has(testName)) {
      throw new DslFailure(`line ${lineNumber}: duplicate test name "${testName}"`, lineNumber);
    }
    names.add(testName);

    const body = caseMatch[2].trim();
    const operatorInfo = findTopLevelOperator(body);
    if (!operatorInfo) {
      throw new DslFailure(`line ${lineNumber}: expected one top-level assertion operator: ==, !=, or ~=`, lineNumber);
    }
    const leftText = body.slice(0, operatorInfo.index).trim();
    const rightText = body.slice(operatorInfo.index + operatorInfo.operator.length).trim();
    if (!leftText || !rightText) {
      throw new DslFailure(`line ${lineNumber}: both sides of the assertion are required`, lineNumber);
    }
    const call = parseCallExpression(leftText, lineNumber);
    const expectedExpression = parseExpression(rightText, lineNumber);
    const expected = literalFromAst(expectedExpression, lineNumber);

    cases.push({
      id: `T${String(cases.length + 1).padStart(3, '0')}`,
      name: testName,
      functionName: call.functionName,
      args: call.args,
      operator: operatorInfo.operator,
      expected,
      line: lineNumber,
      raw: line
    });
  });

  if (functions.size === 0) {
    throw new DslFailure('tests must declare the function signature at least once');
  }
  if (cases.length === 0) {
    throw new DslFailure('tests must contain at least one case');
  }
  if (cases.length > maxCases) {
    throw new DslFailure(`tests contain ${cases.length} cases, above the ${maxCases} case workbench limit`);
  }

  const normalized = {
    functions: [...functions.values()].map(({ name, params }) => ({ name, params })),
    cases: cases.map(({ name, functionName, args, operator, expected }) => ({ name, functionName, args, operator, expected }))
  };

  return {
    functions: [...functions.values()],
    cases,
    count: cases.length,
    hash: sha256Hex(stableStringify(normalized))
  };
}
