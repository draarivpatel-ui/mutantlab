import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const required = ['index.html', 'styles.css', 'src/main.mjs', 'src/worker-entry.mjs', 'vendor/acorn/acorn.mjs', 'vendor/acorn/LICENSE'];
for (const file of required) {
  if (!existsSync(file)) {
    throw new Error(`required build input missing: ${file}`);
  }
}
const index = readFileSync('index.html', 'utf8');
if (!index.includes('./src/main.mjs') || !index.includes('./styles.css')) {
  throw new Error('index.html does not reference the expected static assets');
}
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
for (const entry of ['index.html', 'styles.css', 'src', 'vendor', 'docs', 'LICENSE']) {
  cpSync(entry, join('dist', entry), { recursive: true });
}
const screenshotDir = join('docs', 'screenshots');
const screenshots = readdirSync(screenshotDir).filter((file) => file.endsWith('.png'));
if (!screenshots.length) {
  throw new Error('no committed screenshots found to publish');
}
for (const file of screenshots) {
  const published = join('dist', screenshotDir, file);
  if (!existsSync(published)) {
    throw new Error(`Pages artifact missing screenshot: ${published}`);
  }
}
console.log(`built static site in dist/ with ${screenshots.length} published screenshots`);
