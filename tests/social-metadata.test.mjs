import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const imageUrl = 'https://aariv.xyz/mutantlab/docs/screenshots/mutantlab-1440.png';
const imagePath = 'docs/screenshots/mutantlab-1440.png';

function pngSize(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', 'social image is a PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('social preview metadata uses an absolute committed PNG', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.ok(html.includes(`<meta property="og:image" content="${imageUrl}">`));
  assert.ok(html.includes(`<meta name="twitter:image" content="${imageUrl}">`));
  assert.deepEqual(pngSize(imagePath), { width: 1440, height: 1000 });
});

test('Pages build copies every committed screenshot into the artifact', () => {
  const build = readFileSync('scripts/build.mjs', 'utf8');
  assert.match(build, /'docs'/);
  assert.match(build, /Pages artifact missing screenshot/);
  assert.match(build, /readdirSync\(screenshotDir\)/);
});
