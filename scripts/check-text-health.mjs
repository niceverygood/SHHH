// Text health gate: catches mojibake in source/docs while allowing test fixtures that detect it.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const includeRoots = ['client/src', 'server/src', 'shared', 'tests', 'scripts', 'desktop'];
const includeFiles = ['client/index.html', 'README.md', 'PLAYTEST.md', 'STEAM.md', 'STORE_PAGE.md', 'PRESS_KIT.md'];
const exts = new Set(['.ts', '.tsx', '.js', '.cjs', '.mjs', '.md']);
// Korean UI/docs should use Hangul. CJK ideographs and compatibility ideographs
// are strong signals that UTF-8 Korean text was decoded as another encoding.
const mojibakePattern = /[\uFFFD\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory() && ['app', 'dist', 'node_modules'].includes(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p));
    else if (exts.has(path.extname(ent.name))) out.push(p);
  }
  return out;
}

const files = [
  ...includeRoots.flatMap((dir) => walk(path.join(root, dir))),
  ...includeFiles.map((file) => path.join(root, file)).filter((file) => fs.existsSync(file)),
];

const failures = [];
for (const file of files) {
  const rel = path.relative(root, file).replaceAll(path.sep, '/');
  if (rel === 'scripts/check-text-health.mjs') continue;
  const text = fs.readFileSync(file, 'utf8');
  text.split(/\r?\n/).forEach((line, idx) => {
    if (mojibakePattern.test(line)) {
      failures.push(`${rel}:${idx + 1}: ${line.trim()}`);
    }
  });
}

if (failures.length > 0) {
  console.error('Mojibake-like text found:');
  for (const failure of failures) console.error(failure);
  process.exit(1);
}

console.log(`Text health OK (${files.length} files scanned)`);
