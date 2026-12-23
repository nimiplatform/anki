import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runTest = process.argv.includes('--test');
const force = process.argv.includes('--force');

const exeName = process.platform === 'win32' ? 'nimi-anki-server.exe' : 'nimi-anki-server';
const targetBin = path.join(repoRoot, 'target', 'release', exeName);
const distRustDir = path.join(repoRoot, 'dist-rust');
const stagedBin = path.join(distRustDir, exeName);

function resolveProtocPath() {
  if (process.env.PROTOC_BINARY && existsSync(process.env.PROTOC_BINARY)) {
    return process.env.PROTOC_BINARY;
  }
  const localProtoc = path.join(
    repoRoot,
    '.nimi',
    'local',
    'protoc',
    'bin',
    process.platform === 'win32' ? 'protoc.exe' : 'protoc',
  );
  if (existsSync(localProtoc)) {
    return localProtoc;
  }
  return undefined;
}

function newestMtimeMs(targetPath) {
  let newest = 0;
  if (!existsSync(targetPath)) return newest;
  const stat = statSync(targetPath);
  if (stat.isFile()) return stat.mtimeMs;
  const stack = [targetPath];
  while (stack.length > 0) {
    const current = stack.pop();
    const curStat = statSync(current);
    if (curStat.isFile()) {
      if (curStat.mtimeMs > newest) newest = curStat.mtimeMs;
    } else if (curStat.isDirectory()) {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        if (entry.name === 'target' || entry.name === 'node_modules') continue;
        stack.push(path.join(current, entry.name));
      }
    }
  }
  return newest;
}

function ensureBuildPrereqs() {
  const outDir = path.join(repoRoot, 'out');
  mkdirSync(outDir, { recursive: true });
  const buildHashPath = path.join(outDir, 'buildhash');
  if (!existsSync(buildHashPath)) {
    writeFileSync(buildHashPath, 'nimi-rslib', 'utf8');
  }
  for (const rel of ['ftl/core-repo/core/templates', 'ftl/qt-repo/desktop/templates']) {
    mkdirSync(path.join(repoRoot, rel), { recursive: true });
  }
}

function needsRebuild() {
  if (force || !existsSync(targetBin)) return true;
  const binMtime = statSync(targetBin).mtimeMs;
  const srcMtime = Math.max(
    newestMtimeMs(path.join(repoRoot, 'Cargo.toml')),
    newestMtimeMs(path.join(repoRoot, 'rslib', 'nimi-server')),
    newestMtimeMs(path.join(repoRoot, 'rslib', 'src')),
  );
  return srcMtime > binMtime;
}

ensureBuildPrereqs();

const env = { ...process.env };
const protocPath = resolveProtocPath();
if (protocPath) {
  env.PROTOC_BINARY = protocPath;
  env.PROTOC = protocPath;
}

if (runTest) {
  console.log('[build-rslib-server] Running Rust rslib FSRS/.apkg tests...');
  execFileSync('cargo', ['test', '-p', 'nimi-anki-server', '--', '--nocapture'], {
    cwd: repoRoot,
    env,
    stdio: 'inherit',
  });
}

if (needsRebuild()) {
  console.log('[build-rslib-server] Compiling optimized release nimi-anki-server...');
  execFileSync('cargo', ['build', '--release', '-p', 'nimi-anki-server'], {
    cwd: repoRoot,
    env,
    stdio: 'inherit',
  });
} else {
  console.log('[build-rslib-server] Using up-to-date target/release/' + exeName);
}

mkdirSync(distRustDir, { recursive: true });
copyFileSync(targetBin, stagedBin);
console.log(`[build-rslib-server] Staged ${stagedBin} (${statSync(stagedBin).size.toLocaleString()} bytes)`);
