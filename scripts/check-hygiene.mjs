import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const skipDirs = new Set(['.git', 'node_modules', 'dist', '.chrome-smoke']);
const binaryExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.zip']);
const failures = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (skipDirs.has(entry)) {
      continue;
    }
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      walk(path);
      continue;
    }
    if ([...binaryExtensions].some((ext) => path.endsWith(ext))) {
      continue;
    }
    const text = readFileSync(path, 'utf8');
    if (text.includes('\u2014') || text.includes('\u2013')) {
      failures.push(`${path}: contains an em or en dash`);
    }
    const localPrefix = '/' + 'Users/';
    if (text.includes(localPrefix)) {
      failures.push(`${path}: contains a local user path`);
    }
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) && !path.includes('package-lock') && !path.startsWith('vendor' + '/')) {
      failures.push(`${path}: contains an email-shaped string`);
    }
  }
}
walk('.');
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('hygiene checks passed');
