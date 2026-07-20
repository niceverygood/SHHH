// Prunes non-runtime public art files from client/dist after Vite copies client/public wholesale.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'client', 'dist');
const assetsRoot = path.join(dist, 'assets');
const reportPath = path.join(dist, 'asset-prune-report.json');

if (!fs.existsSync(assetsRoot)) {
  console.warn('[prune-dist-assets] no client/dist/assets directory; skipping');
  process.exit(0);
}

const keepPrefixes = [
  'cohesive/expanded/characters/players/',
  'cohesive/expanded/characters/librarian/',
  'cohesive/loot/',
  'cohesive/props/',
  'cohesive/map/floors/',
  'cohesive/map/walls/',
  'cohesive/addon/mapkit/decals/floor-crack/',
  'cohesive/addon/mapkit/decals/rubber-stamp-mark/',
  'cohesive/screens/',
];

const before = summarize(assetsRoot);
let removedFiles = 0;
let removedBytes = 0;

for (const file of listFiles(assetsRoot)) {
  const rel = slash(path.relative(assetsRoot, file));
  if (!isPublicArtFile(rel)) continue;
  if (keepPrefixes.some((prefix) => rel.startsWith(prefix))) continue;
  const bytes = fs.statSync(file).size;
  fs.rmSync(file, { force: true });
  removedFiles++;
  removedBytes += bytes;
}

removeEmptyDirs(assetsRoot);

const after = summarize(assetsRoot);
fs.writeFileSync(
  reportPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      before,
      after,
      removedFiles,
      removedBytes,
      keptRuntimePrefixes: keepPrefixes,
    },
    null,
    2,
  ),
);

console.log(
  `[prune-dist-assets] removed ${removedFiles} files (${formatBytes(removedBytes)}); dist assets now ${after.count} files (${formatBytes(after.bytes)})`,
);

function isPublicArtFile(rel) {
  if (rel.startsWith('cohesive/') || rel.startsWith('generated/')) return true;
  return /\.(png|jpe?g|webp|json)$/i.test(rel);
}

function summarize(dir) {
  let count = 0;
  let bytes = 0;
  for (const file of listFiles(dir)) {
    count++;
    bytes += fs.statSync(file).size;
  }
  return { count, bytes };
}

function listFiles(dir) {
  const files = [];
  walk(dir, files);
  return files;
}

function walk(dir, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, files);
      continue;
    }
    files.push(full);
  }
}

function removeEmptyDirs(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    removeEmptyDirs(path.join(dir, entry.name));
  }
  if (dir === assetsRoot) return;
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

function slash(value) {
  return value.replaceAll(path.sep, '/');
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}
