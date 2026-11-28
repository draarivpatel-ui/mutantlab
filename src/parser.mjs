import { parse, version } from '../vendor/acorn/acorn.mjs';
import { sha256Hex } from './hash.mjs';
import { BLOCKED_GLOBAL_IDENTIFIERS } from './blocked-globals.mjs';

export const PARSER_NAME = 'acorn';
export const PARSER_VERSION = version;
export const DEFAULT_MAX_SOURCE_BYTES = 20000;

const METADATA_KEYS = new Set(['start', 'end', 'loc', 'range']);

export class ParseFailure extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'ParseFailure';
    this.details = details;
  }
}

export function walk(node, visitor) {
  if (!node || typeof node.type !== 'string') {
    return;
  }
  const visitNode = (current, parent, ancestors) => {
    visitor(current, parent, ancestors);
    const childAncestors = [...ancestors, current];
    for (const key of Object.keys(current)) {
      if (METADATA_KEYS.has(key)) {
        continue;
      }
      const value = current[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item.type === 'string') {
            visitNode(item, current, childAncestors);
          }
        }
      } else if (value && typeof value.type === 'string') {
        visitNode(value, current, childAncestors);
      }
    }
  };
  visitNode(node, null, []);
}

export function normalizeSourceForHash(source) {
  return String(source).replace(/\r\n?/g, '\n').replace(/[\t ]+$/gm, '').trimEnd();
}

export function sourceHash(source) {
  return sha256Hex(normalizeSourceForHash(source));
}

function formatLocation(node) {
  if (node && node.loc) {
    return `line ${node.loc.start.line}, column ${node.loc.start.column + 1}`;
  }
  return 'unknown location';
}

const UNSUPPORTED_TYPES = new Set([
  'ImportDeclaration',
  'ImportExpression',
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration',
  'ClassDeclaration',
  'ClassExpression',
  'WithStatement',
  'DebuggerStatement',
  'AwaitExpression',
  'YieldExpression',
  'MetaProperty',
  'TaggedTemplateExpression'
]);

const FORBIDDEN_IDENTIFIERS = new Set(BLOCKED_GLOBAL_IDENTIFIERS);
const PROTOTYPE_CHAIN_PROPERTIES = new Set(['constructor', 'prototype', '__proto__']);
const LEGACY_PROTOTYPE_ACCESSORS = new Set(['__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const LOCALE_SENSITIVE_PROPERTIES = new Set([
  'localeCompare',
  'toLocaleString',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'toLocaleDateString',
  'toLocaleTimeString'
]);

function memberPropertyName(node) {
  if (!node.computed) {
    return node.property && node.property.type === 'Identifier' ? node.property.name : null;
  }
  if (node.property && node.property.type === 'Literal' && typeof node.property.value === 'string') {
    return node.property.value;
  }
  return null;
}

function isUnsupportedComputedMember(node) {
  if (!node.computed) {
    return false;
  }
  if (!node.property || node.property.type !== 'Literal') {
    return true;
  }
  return typeof node.property.value !== 'string' && typeof node.property.value !== 'number';
}

function fixedPropertyKeyName(node) {
  if (!node || node.computed) {
    return null;
  }
  if (node.key && node.key.type === 'Identifier') {
    return node.key.name;
  }
  if (node.key && node.key.type === 'Literal' && (typeof node.key.value === 'string' || typeof node.key.value === 'number')) {
    return String(node.key.value);
  }
  return null;
}

export function validateAst(ast) {
  const errors = [];
  walk(ast, (node, parent) => {
    if (UNSUPPORTED_TYPES.has(node.type)) {
      errors.push(`${node.type} is outside the teaching workbench subset at ${formatLocation(node)}`);
    }
    if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')) {
      if (node.async) {
        errors.push(`async functions are not supported at ${formatLocation(node)}`);
      }
      if (node.generator) {
        errors.push(`generator functions are not supported at ${formatLocation(node)}`);
      }
    }
    if (node.type === 'Identifier' && FORBIDDEN_IDENTIFIERS.has(node.name)) {
      errors.push(`"${node.name}" is blocked because the workbench is offline and deterministic at ${formatLocation(node)}`);
    }
    if (node.type === 'Identifier' && node.name.startsWith('__ml_')) {
      errors.push(`"${node.name}" is reserved for coverage instrumentation at ${formatLocation(node)}`);
    }
    if (node.type === 'Identifier' && node.name === 'arguments') {
      errors.push(`"arguments" is outside the teaching workbench subset because it can expose harness inputs at ${formatLocation(node)}`);
    }
    if (node.type === 'MemberExpression') {
      if (isUnsupportedComputedMember(node)) {
        errors.push(`computed member access must use a fixed string or numeric literal in this workbench at ${formatLocation(node)}`);
      }
      const propertyName = memberPropertyName(node);
      if (propertyName && PROTOTYPE_CHAIN_PROPERTIES.has(propertyName)) {
        errors.push(`prototype-chain access through "${propertyName}" is blocked at ${formatLocation(node)}`);
      }
      if (propertyName && LEGACY_PROTOTYPE_ACCESSORS.has(propertyName)) {
        errors.push(`legacy prototype accessor "${propertyName}" is blocked because it can expose shared prototypes at ${formatLocation(node)}`);
      }
      if (propertyName && LOCALE_SENSITIVE_PROPERTIES.has(propertyName)) {
        errors.push(`locale-dependent "${propertyName}" is blocked because reports must be deterministic at ${formatLocation(node)}`);
      }
      if (
        node.object && node.object.type === 'Identifier' && node.object.name === 'Math' &&
        propertyName === 'random'
      ) {
        errors.push(`Math.random is blocked because reports must be deterministic at ${formatLocation(node)}`);
      }
    }
    if (node.type === 'Property') {
      if (node.computed) {
        errors.push(`computed object keys are outside the teaching workbench subset at ${formatLocation(node)}`);
      }
      const keyName = fixedPropertyKeyName(node);
      if (keyName && PROTOTYPE_CHAIN_PROPERTIES.has(keyName)) {
        errors.push(`object key "${keyName}" is blocked because it can expose prototype-chain behavior at ${formatLocation(node)}`);
      }
      if (keyName && LEGACY_PROTOTYPE_ACCESSORS.has(keyName)) {
        errors.push(`legacy prototype accessor key "${keyName}" is blocked because it can expose shared prototypes at ${formatLocation(node)}`);
      }
    }
    if (node.type === 'FunctionDeclaration') {
      for (const param of node.params) {
        if (param.type !== 'Identifier') {
          errors.push(`function parameters must be simple names in this workbench at ${formatLocation(param)}`);
        }
      }
    }
    if (node.type === 'SpreadElement') {
      errors.push(`spread syntax is not supported in the teaching subset at ${formatLocation(node)}`);
    }
  });
  return errors;
}

export function collectFunctions(ast) {
  const functions = [];
  const seen = new Set();
  for (const statement of ast.body) {
    if (statement.type !== 'FunctionDeclaration' || !statement.id) {
      continue;
    }
    if (seen.has(statement.id.name)) {
      throw new ParseFailure(`duplicate top-level function "${statement.id.name}"`, [
        { line: statement.loc.start.line, message: 'duplicate function name' }
      ]);
    }
    seen.add(statement.id.name);
    functions.push({
      name: statement.id.name,
      params: statement.params.map((param) => param.name),
      line: statement.loc.start.line,
      node: statement
    });
  }
  return functions;
}

export function parseSource(source, options = {}) {
  const maxSourceBytes = options.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES;
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new ParseFailure('source must be a non-empty string');
  }
  const byteLength = new TextEncoder().encode(source).length;
  if (byteLength > maxSourceBytes) {
    throw new ParseFailure(`source is ${byteLength} bytes, above the ${maxSourceBytes} byte workbench limit`);
  }

  let ast;
  const tokens = [];
  const parseOptions = {
    ecmaVersion: 2022,
    sourceType: 'script',
    locations: true,
    ranges: true,
    allowHashBang: false
  };
  try {
    ast = parse(source, {
      ...parseOptions,
      onToken: tokens
    });
  } catch (error) {
    throw new ParseFailure(`JavaScript parse error: ${error.message}`, [
      { line: error.loc ? error.loc.line : 0, message: error.message }
    ]);
  }

  const validationErrors = validateAst(ast);
  if (validationErrors.length > 0) {
    throw new ParseFailure(validationErrors.join('; '), validationErrors.map((message) => ({ message })));
  }

  try {
    parse(source, {
      ...parseOptions,
      strict: true
    });
  } catch (error) {
    throw new ParseFailure(`JavaScript strict-mode parse error: ${error.message}`, [
      { line: error.loc ? error.loc.line : 0, message: error.message }
    ]);
  }

  const functions = collectFunctions(ast);
  if (functions.length === 0) {
    throw new ParseFailure('source must declare at least one top-level function');
  }

  return {
    ast,
    source,
    tokens,
    functions,
    functionNames: functions.map((fn) => fn.name),
    parser: { name: PARSER_NAME, version: PARSER_VERSION },
    hash: sourceHash(source),
    lineCount: source.split('\n').length
  };
}
