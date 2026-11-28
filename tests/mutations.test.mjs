import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource } from '../src/parser.mjs';
import { applyEdits, generateMutants } from '../src/mutator.mjs';
import { arithmeticOperator } from '../src/mutations/arithmetic.mjs';
import { boundaryOperator } from '../src/mutations/boundary.mjs';
import { booleanOperator } from '../src/mutations/boolean.mjs';
import { literalOperator } from '../src/mutations/literal.mjs';
import { returnsOperator } from '../src/mutations/returns.mjs';
import { branchesOperator } from '../src/mutations/branches.mjs';
import { argumentsOperator } from '../src/mutations/arguments.mjs';
import { mutationOperators } from '../src/mutations/registry.mjs';

function candidatesFor(operator, source) {
  const parsed = parseSource(source);
  return operator.createMutations(parsed.ast, source, parsed.tokens);
}

test('arithmetic operator mutates plus to minus', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a + b; }');
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].replacement, '-');
});

test('arithmetic operator mutates minus to plus', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a - b; }');
  assert.equal(candidates[0].replacement, '+');
});

test('arithmetic operator mutates multiplication to division', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a * b; }');
  assert.equal(candidates[0].replacement, '/');
});

test('arithmetic operator mutates division to multiplication', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a / b; }');
  assert.equal(candidates[0].replacement, '*');
});

test('arithmetic operator mutates remainder to multiplication', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a % b; }');
  assert.equal(candidates[0].replacement, '*');
});

test('arithmetic operator mutates exponentiation to multiplication', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a ** b; }');
  assert.equal(candidates[0].replacement, '*');
});

test('arithmetic candidates retain expression metadata', () => {
  const candidates = candidatesFor(arithmeticOperator, 'function f(a, b) { return a + b; }');
  assert.equal(candidates[0].metadata.left, 'a');
  assert.equal(candidates[0].metadata.right, 'b');
  assert.equal(candidates[0].metadata.function.name, 'f');
});

test('boundary operator mutates less-than to less-than-or-equal', () => {
  const candidates = candidatesFor(boundaryOperator, 'function f(a, b) { return a < b; }');
  assert.equal(candidates[0].replacement, '<=');
});

test('boundary operator mutates less-than-or-equal to strict less-than', () => {
  const candidates = candidatesFor(boundaryOperator, 'function f(a, b) { return a <= b; }');
  assert.equal(candidates[0].replacement, '<');
});

test('boundary operator mutates greater-than to greater-than-or-equal', () => {
  const candidates = candidatesFor(boundaryOperator, 'function f(a, b) { return a > b; }');
  assert.equal(candidates[0].replacement, '>=');
});

test('boundary operator mutates greater-than-or-equal to strict greater-than', () => {
  const candidates = candidatesFor(boundaryOperator, 'function f(a, b) { return a >= b; }');
  assert.equal(candidates[0].replacement, '>');
});

test('boundary metadata detects a numeric right side', () => {
  const candidates = candidatesFor(boundaryOperator, 'function f(a) { return a < 10; }');
  assert.deepEqual(candidates[0].metadata.numeric, { side: 'right', value: 10 });
});

test('boolean operator removes a negation without deleting the argument', () => {
  const candidates = candidatesFor(booleanOperator, 'function f(a) { return !a; }');
  assert.equal(candidates.length, 1);
  const mutated = applyEdits('function f(a) { return !a; }', candidates[0].edits);
  assert.equal(mutated, 'function f(a) { return a; }');
});

test('boolean operator inverts true to false', () => {
  const candidates = candidatesFor(booleanOperator, 'function f() { return true; }');
  assert.ok(candidates.some((candidate) => candidate.replacement === 'false'));
});

test('boolean operator inverts false to true', () => {
  const candidates = candidatesFor(booleanOperator, 'function f() { return false; }');
  assert.ok(candidates.some((candidate) => candidate.replacement === 'true'));
});

test('literal operator mutates zero to one', () => {
  const candidates = candidatesFor(literalOperator, 'function f() { return 0; }');
  assert.equal(candidates[0].replacement, '1');
});

test('literal operator mutates one to zero', () => {
  const candidates = candidatesFor(literalOperator, 'function f() { return 1; }');
  assert.equal(candidates[0].replacement, '0');
});

test('literal operator decrements positive integers above one', () => {
  const candidates = candidatesFor(literalOperator, 'function f() { return 100; }');
  assert.equal(candidates[0].replacement, '99');
});

test('literal operator perturbs decimals deterministically', () => {
  const candidates = candidatesFor(literalOperator, 'function f() { return 2.5; }');
  assert.equal(candidates[0].replacement, '3');
});

test('literal operator skips the numeric half of a negative unary literal', () => {
  const candidates = candidatesFor(literalOperator, 'function f() { return -3; }');
  assert.equal(candidates.length, 0);
});

test('return operator replaces a numeric return with a wrong constant', () => {
  const candidates = candidatesFor(returnsOperator, 'function f() { return 42; }');
  assert.equal(candidates[0].replacement, '0');
});

test('return operator replaces an object return with null', () => {
  const candidates = candidatesFor(returnsOperator, 'function f() { return { ok: true }; }');
  assert.equal(candidates[0].replacement, 'null');
});

test('return operator replaces null with zero', () => {
  const candidates = candidatesFor(returnsOperator, 'function f() { return null; }');
  assert.equal(candidates[0].replacement, '0');
});

test('condition deletion produces true and false variants', () => {
  const candidates = candidatesFor(branchesOperator, 'function f(a) { if (a) { return 1; } return 0; }');
  assert.deepEqual(candidates.map((candidate) => candidate.replacement), ['true', 'false']);
});

test('condition deletion records whether an else branch exists', () => {
  const candidates = candidatesFor(branchesOperator, 'function f(a) { if (a) { return 1; } else { return 0; } }');
  assert.equal(candidates[0].metadata.hasElse, true);
});

test('argument order trap swaps same-type identifier arguments', () => {
  const candidates = candidatesFor(argumentsOperator, 'function f(a, b) { return a - b; }\nfunction g() { return f(a, b); }');
  const call = candidates.find((candidate) => candidate.metadata.first === 'a');
  assert.ok(call);
  assert.equal(call.replacement, 'b, a');
});

test('argument order trap swaps same-type numeric literal arguments', () => {
  const candidates = candidatesFor(argumentsOperator, 'function f(a, b) { return a - b; }\nfunction g() { return f(10, 2); }');
  assert.equal(candidates.length, 1);
});

test('argument order trap skips mixed static types', () => {
  const candidates = candidatesFor(argumentsOperator, 'function f(a, b) { return a; }\nfunction g() { return f(10, "x"); }');
  assert.equal(candidates.length, 0);
});

test('generateMutants emits deterministic ids and ordering', () => {
  const source = 'function f(a) { if (a < 10) { return a + 1; } return 0; }';
  const first = generateMutants(source);
  const second = generateMutants(source);
  assert.deepEqual(first.mutants.map((mutant) => [mutant.id, mutant.operator, mutant.line]), second.mutants.map((mutant) => [mutant.id, mutant.operator, mutant.line]));
});

test('generateMutants dedupes equivalent return mutations', () => {
  const result = generateMutants('function f() { return true; }');
  assert.ok(result.duplicateCount >= 1);
  const hashes = result.mutants.map((mutant) => mutant.normalizedHash);
  assert.equal(new Set(hashes).size, hashes.length);
});

test('generateMutants rejects no-op condition replacement', () => {
  const result = generateMutants('function f() { if (true) { return 1; } return 0; }');
  assert.ok(result.noOpCount >= 1);
});

test('generateMutants enforces the mutant cap after dedupe', () => {
  const source = 'function f(a) { if (a < 10) { return a + 1; } return 0; }';
  const result = generateMutants(source, { cap: 3 });
  assert.equal(result.count, 3);
  assert.ok(result.cappedCount > 0);
});

test('generateMutants counts included operators', () => {
  const source = 'function f(a) { if (a < 10) { return a + 1; } return 0; }';
  const result = generateMutants(source);
  assert.ok(result.includedCountByType['arithmetic-swap'] >= 1);
  assert.ok(result.includedCountByType['comparison-boundary'] >= 1);
  assert.ok(result.includedCountByType['condition-deletion'] >= 1);
});

test('mutant diffs contain removed and added source lines', () => {
  const result = generateMutants('function f(a) { return a + 1; }');
  const arithmetic = result.mutants.find((mutant) => mutant.operator === 'arithmetic-swap');
  assert.match(arithmetic.diff, /return a \+ 1/);
  assert.match(arithmetic.diff, /return a - 1/);
});

test('all seven MVP operators are registered in blueprint order', () => {
  assert.deepEqual(mutationOperators.map((operator) => operator.id), [
    'arithmetic-swap',
    'comparison-boundary',
    'boolean-inversion',
    'literal-perturbation',
    'return-replacement',
    'condition-deletion',
    'argument-order-trap'
  ]);
});

test('applyEdits applies two non-overlapping edits in either input order', () => {
  const source = 'abcd';
  const edits = [
    { start: 2, end: 3, text: 'X' },
    { start: 0, end: 1, text: 'Y' }
  ];
  assert.equal(applyEdits(source, edits), 'YbXd');
});

test('applyEdits rejects overlapping edits', () => {
  assert.throws(() => applyEdits('abcd', [
    { start: 0, end: 2, text: 'x' },
    { start: 1, end: 3, text: 'y' }
  ]), /overlap/);
});

test('applyEdits rejects invalid ranges', () => {
  assert.throws(() => applyEdits('abcd', [{ start: -1, end: 2, text: 'x' }]), /invalid/);
});
