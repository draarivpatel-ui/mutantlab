import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTestDsl, DslFailure } from '../src/testdsl.mjs';

const basic = `function clampScore(score, bonus)
case "caps at one hundred": clampScore(96, 10) == 100
case "keeps normal sum": clampScore(70, 10) == 80
`;

test('parseTestDsl parses function signatures and cases', () => {
  const parsed = parseTestDsl(basic);
  assert.equal(parsed.functions[0].name, 'clampScore');
  assert.deepEqual(parsed.functions[0].params, ['score', 'bonus']);
  assert.equal(parsed.count, 2);
});

test('case ids are deterministic and padded', () => {
  const parsed = parseTestDsl(basic);
  assert.deepEqual(parsed.cases.map((item) => item.id), ['T001', 'T002']);
});

test('numeric arguments include decimals and negative numbers', () => {
  const parsed = parseTestDsl('function f(a, b)\ncase "n": f(-2.5, 4) == 1\n');
  assert.deepEqual(parsed.cases[0].args, [-2.5, 4]);
});

test('string arguments support double quotes', () => {
  const parsed = parseTestDsl('function f(a)\ncase "s": f("hello world") == "hello world"\n');
  assert.equal(parsed.cases[0].args[0], 'hello world');
});

test('string arguments support single quotes', () => {
  const parsed = parseTestDsl("function f(a)\ncase \"s\": f('hello') == 'hello'\n");
  assert.equal(parsed.cases[0].args[0], 'hello');
});

test('boolean and null literals parse', () => {
  const parsed = parseTestDsl('function f(a, b)\ncase "b": f(true, null) == false\n');
  assert.deepEqual(parsed.cases[0].args, [true, null]);
  assert.equal(parsed.cases[0].expected, false);
});

test('array literals parse recursively', () => {
  const parsed = parseTestDsl('function f(a)\ncase "a": f([1, [2, 3]]) ~= [1, [2, 3]]\n');
  assert.deepEqual(parsed.cases[0].args[0], [1, [2, 3]]);
  assert.equal(parsed.cases[0].operator, '~=');
});

test('object literals parse with quoted and identifier keys', () => {
  const parsed = parseTestDsl('function f(a)\ncase "o": f({x: 1, "why": true}) ~= {"x":1,"why":true}\n');
  assert.deepEqual(parsed.cases[0].args[0], { x: 1, why: true });
});

test('inequality operator parses', () => {
  const parsed = parseTestDsl('function f(a)\ncase "i": f(1) != 2\n');
  assert.equal(parsed.cases[0].operator, '!=');
});

test('empty parameter lists parse', () => {
  const parsed = parseTestDsl('function f()\ncase "z": f() == 1\n');
  assert.deepEqual(parsed.functions[0].params, []);
  assert.deepEqual(parsed.cases[0].args, []);
});

test('blank lines and comments are ignored', () => {
  const parsed = parseTestDsl(`# heading\n\nfunction f(a)\n// note\ncase "x": f(1) == 1\n`);
  assert.equal(parsed.count, 1);
});

test('CRLF input is accepted', () => {
  const parsed = parseTestDsl('function f(a)\r\ncase "x": f(1) == 1\r\n');
  assert.equal(parsed.count, 1);
});

test('test hash is stable for identical input', () => {
  assert.equal(parseTestDsl(basic).hash, parseTestDsl(basic).hash);
});

test('test hash changes when expected value changes', () => {
  const changed = basic.replace('== 100', '== 99');
  assert.notEqual(parseTestDsl(basic).hash, parseTestDsl(changed).hash);
});

test('multiple function signatures are accepted', () => {
  const parsed = parseTestDsl('function f(a)\nfunction g(a)\ncase "x": f(1) == 1\ncase "y": g(1) == 1\n');
  assert.deepEqual(parsed.functions.map((fn) => fn.name), ['f', 'g']);
});

test('escaped quotes in test names parse', () => {
  const parsed = parseTestDsl('function f(a)\ncase "uses \\"quotes\\" well": f(1) == 1\n');
  assert.equal(parsed.cases[0].name, 'uses "quotes" well');
});

test('rejects empty input', () => {
  assert.throws(() => parseTestDsl(''), DslFailure);
});

test('rejects missing function signature', () => {
  assert.throws(() => parseTestDsl('case "x": f(1) == 1\n'), /function signature/);
});

test('rejects no cases', () => {
  assert.throws(() => parseTestDsl('function f(a)\n'), /at least one case/);
});

test('rejects malformed lines', () => {
  assert.throws(() => parseTestDsl('function f(a)\nthis is not a case\n'), /expected/);
});

test('rejects duplicate test names', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1) == 1\ncase "x": f(2) == 2\n'), /duplicate/);
});

test('rejects invalid parameter names', () => {
  assert.throws(() => parseTestDsl('function f(1bad)\ncase "x": f(1) == 1\n'), /parameter/);
});

test('rejects non-call left sides', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f == 1\n'), /direct function call/);
});

test('rejects method calls as test targets', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": obj.f(1) == 1\n'), /direct function call/);
});

test('rejects nonliteral expected expressions', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1) == a + 1\n'), /only literal/);
});

test('rejects regular expression literals', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1) == /x/\n'), /regular expressions/);
});

test('rejects sparse arrays', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f([1,,2]) == 1\n'), /sparse/i);
});

test('rejects prototype pollution keys', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f({"__proto__": {"x": 1}}) == 1\n'), /not allowed/);
});

test('rejects spread arguments', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(...[1]) == 1\n'), /only literal/);
});

test('rejects missing assertion operator', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1)\n'), /assertion operator/);
});

test('rejects missing right side', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1) == \n'), /both sides/);
});

test('rejects trailing expression input', () => {
  assert.throws(() => parseTestDsl('function f(a)\ncase "x": f(1) == 1 2\n'), /trailing|parse expression/i);
});

test('case cap is enforced', () => {
  const lines = ['function f(a)'];
  for (let index = 0; index < 5; index += 1) {
    lines.push(`case "x${index}": f(${index}) == ${index}`);
  }
  assert.throws(() => parseTestDsl(lines.join('\n'), { maxCases: 4 }), /above the 4 case/);
});

test('case cap allows the exact maximum', () => {
  const lines = ['function f(a)'];
  for (let index = 0; index < 4; index += 1) {
    lines.push(`case "x${index}": f(${index}) == ${index}`);
  }
  assert.equal(parseTestDsl(lines.join('\n'), { maxCases: 4 }).count, 4);
});
