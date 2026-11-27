import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createStaticServer } from '../scripts/serve.mjs';

async function listen(server) {
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  return server.address().port;
}

async function close(server) {
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

test('static server rejects traversal into a sibling with a shared path prefix', async () => {
  const base = mkdtempSync(join(tmpdir(), 'mutantlab-serve-'));
  const root = join(base, 'app');
  const sibling = join(base, 'app-secret');
  mkdirSync(root);
  mkdirSync(sibling);
  writeFileSync(join(root, 'index.html'), 'safe index');
  writeFileSync(join(sibling, 'secret.txt'), 'must not be served');

  const server = createStaticServer(root);
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/..%2Fapp-secret%2Fsecret.txt`);
    const body = await response.text();
    assert.equal(response.status, 403);
    assert.equal(body.includes('must not be served'), false);
  } finally {
    await close(server);
    rmSync(base, { recursive: true, force: true });
  }
});

test('static server answers malformed encoded paths without crashing', async () => {
  const base = mkdtempSync(join(tmpdir(), 'mutantlab-serve-'));
  const root = join(base, 'app');
  mkdirSync(root);
  writeFileSync(join(root, 'index.html'), 'safe index');

  const server = createStaticServer(root);
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/%E0%A4%A`);
    assert.equal(response.status, 400);
  } finally {
    await close(server);
    rmSync(base, { recursive: true, force: true });
  }
});

test('static server rejects a symlink that escapes the served root', async () => {
  const base = mkdtempSync(join(tmpdir(), 'mutantlab-serve-'));
  const root = join(base, 'app');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, 'index.html'), 'safe index');
  writeFileSync(join(outside, 'secret.txt'), 'must not be served');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'linked-secret.txt'));

  const server = createStaticServer(root);
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/linked-secret.txt`);
    const body = await response.text();
    assert.equal(response.status, 403);
    assert.equal(body.includes('must not be served'), false);
  } finally {
    await close(server);
    rmSync(base, { recursive: true, force: true });
  }
});
