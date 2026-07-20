// Stages the built client + server into desktop/app/ keeping the repo-relative layout
// (server code resolves the client at ../../../../client/dist from its own compiled path).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const appDir = path.join(__dirname, 'app');
const staged = [];

for (const [from, to] of [
  [path.join(root, 'server', 'dist'), path.join(appDir, 'server', 'dist')],
  [path.join(root, 'client', 'dist'), path.join(appDir, 'client', 'dist')],
]) {
  if (!fs.existsSync(from)) {
    console.error(`[copy-app] missing ${from} - run "npm run build" at the repo root first`);
    process.exit(1);
  }
  fs.rmSync(to, { recursive: true, force: true });
  // copy entry-by-entry: one big cpSync was observed silently dropping siblings of a huge subdir
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from)) {
    fs.cpSync(path.join(from, entry), path.join(to, entry), { recursive: true });
  }
  const sourceManifest = collectFiles(from);
  const stagedManifest = collectFiles(to);
  if (JSON.stringify(sourceManifest) !== JSON.stringify(stagedManifest)) {
    console.error(`[copy-app] manifest mismatch after copying ${from}`);
    process.exit(1);
  }
  staged.push({
    source: path.relative(root, from).replaceAll(path.sep, '/'),
    target: path.relative(__dirname, to).replaceAll(path.sep, '/'),
    files: stagedManifest,
  });
  console.log(`[copy-app] ${from} -> ${to} (${stagedManifest.length} files)`);
}

fs.writeFileSync(
  path.join(appDir, 'build-manifest.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), staged }, null, 2),
);

function collectFiles(dir) {
  const files = [];
  walk(dir, dir, files);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function walk(rootDir, current, files) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) {
      walk(rootDir, full, files);
      continue;
    }
    const buf = fs.readFileSync(full);
    files.push({
      path: path.relative(rootDir, full).replaceAll(path.sep, '/'),
      bytes: buf.byteLength,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    });
  }
}
