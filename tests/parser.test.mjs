import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource, ParseFailure, sourceHash, walk } from '../src/parser.mjs';

const validSource = `function add(a, b) {
  return a + b;
}

function twice(value) {
  return add(value, value);
}
`;

test('parseSource extracts top-level functions and parameters', () => {
  const parsed = parseSource(validSource);
  assert.deepEqual(parsed.functionNames, ['add', 'twice']);
  assert.deepEqual(parsed.functions[0].params, ['a', 'b']);
  assert.equal(parsed.functions[0].line, 1);
});

test('parseSource exposes the vendored parser identity', () => {
  const parsed = parseSource(validSource);
  assert.equal(parsed.parser.name, 'acorn');
  assert.match(parsed.parser.version, /^\d+\.\d+\.\d+$/);
});

test('parseSource records line count', () => {
  assert.equal(parseSource(validSource).lineCount, validSource.split('\n').length);
});

test('sourceHash is stable for identical input', () => {
  assert.equal(sourceHash(validSource), sourceHash(validSource));
});

test('sourceHash normalizes CRLF line endings', () => {
  assert.equal(sourceHash('function a() {\r\n  return 1;\r\n}'), sourceHash('function a() {\n  return 1;\n}'));
});

test('sourceHash preserves trailing spaces as exact input identity', () => {
  assert.notEqual(sourceHash('function a() {  \n  return 1;\n}'), sourceHash('function a() {\n  return 1;\n}'));
});

test('sourceHash preserves significant trailing spaces inside template literals', () => {
  const withSpace = 'function a() { return `a  \nb`; }';
  const withoutSpace = 'function a() { return `a\nb`; }';
  assert.notEqual(sourceHash(withSpace), sourceHash(withoutSpace));
});

test('sourceHash changes when executable text changes', () => {
  assert.notEqual(sourceHash('function a() { return 1; }'), sourceHash('function a() { return 2; }'));
});

test('parseSource rejects an empty string', () => {
  assert.throws(() => parseSource(''), ParseFailure);
});

test('parseSource rejects whitespace only input', () => {
  assert.throws(() => parseSource('  \n\t '), ParseFailure);
});

test('parseSource rejects invalid JavaScript', () => {
  assert.throws(() => parseSource('function broken( { return 1; }'), /parse error/i);
});

test('parseSource rejects source above the byte cap', () => {
  assert.throws(() => parseSource(`function a() { return 1; } // ${'x'.repeat(200)}`, { maxSourceBytes: 100 }), /byte/);
});

test('parseSource rejects modules with imports', () => {
  assert.throws(() => parseSource('import x from "./x.js"; function a() { return 1; }'), ParseFailure);
});

test('parseSource rejects exports', () => {
  assert.throws(() => parseSource('function a() { return 1; } export { a };'), ParseFailure);
});

test('parseSource rejects classes', () => {
  assert.throws(() => parseSource('class Box {}\nfunction a() { return 1; }'), /ClassDeclaration/);
});

test('parseSource rejects async functions', () => {
  assert.throws(() => parseSource('async function a() { return 1; }'), /async/);
});

test('parseSource rejects generator functions', () => {
  assert.throws(() => parseSource('function* a() { yield 1; }'), /generator|YieldExpression/);
});

test('parseSource rejects with statements', () => {
  assert.throws(() => parseSource('function a(obj) { with (obj) { return x; } }'), /WithStatement/);
});

test('parseSource rejects debugger statements', () => {
  assert.throws(() => parseSource('function a() { debugger; return 1; }'), /DebuggerStatement/);
});

test('parseSource rejects eval', () => {
  assert.throws(() => parseSource('function a() { return eval("1"); }'), /eval/);
});

test('parseSource rejects fetch', () => {
  assert.throws(() => parseSource('function a() { return fetch("/x"); }'), /fetch/);
});

test('parseSource rejects DOM access', () => {
  assert.throws(() => parseSource('function a() { return document.title; }'), /document/);
});

test('parseSource rejects window access', () => {
  assert.throws(() => parseSource('function a() { return window.answer; }'), /window/);
});

test('parseSource rejects Math.random', () => {
  assert.throws(() => parseSource('function a() { return Math.random(); }'), /Math\.random/);
});

test('parseSource allows deterministic Math functions', () => {
  const parsed = parseSource('function a() { return Math.round(1.4); }');
  assert.deepEqual(parsed.functionNames, ['a']);
});

test('parseSource rejects duplicate top-level function names', () => {
  assert.throws(() => parseSource('function a() { return 1; }\nfunction a() { return 2; }'), /duplicate/);
});

test('parseSource rejects destructured parameters', () => {
  assert.throws(() => parseSource('function a({ x }) { return x; }'), /simple names/);
});

test('parseSource rejects spread syntax', () => {
  assert.throws(() => parseSource('function a(xs) { return Math.max(...xs); }'), /spread/);
});

test('parseSource rejects source without top-level functions', () => {
  assert.throws(() => parseSource('const x = 1;'), /at least one/);
});

test('walk visits nested nodes with ancestors', () => {
  const parsed = parseSource(validSource);
  let sawReturn = false;
  walk(parsed.ast, (node, parent, ancestors) => {
    if (node.type === 'ReturnStatement') {
      sawReturn = true;
      assert.equal(parent.type, 'BlockStatement');
      assert.ok(ancestors.some((ancestor) => ancestor.type === 'FunctionDeclaration'));
    }
  });
  assert.equal(sawReturn, true);
});
