import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Hex } from '../src/hash.mjs';
import { canonicalize, stableStringify, roundNumber } from '../src/stable.mjs';

function nodeHash(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

test('sha256 matches the empty string vector', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('sha256 matches the abc vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256 matches Node crypto for ASCII input', () => {
  assert.equal(sha256Hex('MutantLab deterministic report'), nodeHash('MutantLab deterministic report'));
});

test('sha256 matches Node crypto for Unicode input', () => {
  assert.equal(sha256Hex('π mutation testing ✓'), nodeHash('π mutation testing ✓'));
});

test('sha256 matches Node crypto across a chunk boundary', () => {
  const input = 'x'.repeat(10000);
  assert.equal(sha256Hex(input), nodeHash(input));
});

test('sha256 is deterministic for repeated calls', () => {
  assert.equal(sha256Hex('same input'), sha256Hex('same input'));
});

test('sha256 changes for a one character change', () => {
  assert.notEqual(sha256Hex('same input'), sha256Hex('same input!'));
});

test('stableStringify sorts object keys recursively', () => {
  const value = { z: 1, a: { d: 2, b: 3 } };
  assert.equal(stableStringify(value), '{"a":{"b":3,"d":2},"z":1}');
});

test('stableStringify preserves array order', () => {
  assert.equal(stableStringify({ list: [3, 1, 2] }), '{"list":[3,1,2]}');
});

test('canonicalize keeps undefined, non-finite numbers, negative zero, and bigint values distinct', () => {
  assert.deepEqual(canonicalize({ a: undefined, b: Number.NaN, c: Infinity, d: -0, e: 1n }), {
    a: null,
    b: { type: 'number', value: 'NaN' },
    c: { type: 'number', value: 'Infinity' },
    d: { type: 'number', value: '-0' },
    e: { type: 'bigint', value: '1' }
  });
});

test('stableStringify supports pretty output', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }, 2), '{\n  "a": 2,\n  "b": 1\n}');
});

test('roundNumber rounds to the requested digit count', () => {
  assert.equal(roundNumber(12.3456, 2), 12.35);
  assert.equal(roundNumber(1.005, 2), 1.01);
});
