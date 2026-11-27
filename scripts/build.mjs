import { cpSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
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
for (const entry of ['index.html', 'styles.css', 'src', 'vendor', 'LICENSE']) {
  cpSync(entry, join('dist', entry), { recursive: true });
}
console.log('built static site in dist/');
