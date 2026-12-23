import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runTest = process.argv.includes('--test');
const force = process.argv.includes('--force');
const ifMissing = process.argv.includes('--if-missing');

const PROTOC_VERSION = '31.1';
const exeName = process.platform === 'win32' ? 'nimi-anki-server.exe' : 'nimi-anki-server';
const protocExeName = process.platform === 'win32' ? 'protoc.exe' : 'protoc';
const targetBin = path.join(repoRoot, 'target', 'release', exeName);
const distRustDir = path.join(repoRoot, 'dist-rust');
const stagedBin = path.join(distRustDir, exeName);
const localProtocDir = path.join(repoRoot, '.nimi', 'local', 'protoc');
const localProtocBin = path.join(localProtocDir, 'bin', protocExeName);

function resolveExistingExecutable(candidate) {
  if (!candidate) return undefined;
  if (existsSync(candidate)) return candidate;
  if (process.platform === 'win32' && !candidate.toLowerCase().endsWith('.exe')) {
    const withExe = `${candidate}.exe`;
    if (existsSync(withExe)) return withExe;
  }
  return undefined;
}

function findInPath(commandName) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, commandName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function resolveProtocPath() {
  for (const candidate of [
    process.env.PROTOC_BINARY,
    process.env.PROTOC,
    localProtocBin,
    path.join(repoRoot, 'out', 'extracted', 'protoc', 'bin', protocExeName),
  ]) {
    const resolved = resolveExistingExecutable(candidate);
    if (resolved) return resolved;
  }
  return findInPath(protocExeName);
}

function resolveProtocArchiveName() {
  if (process.platform === 'win32') {
    return process.arch === 'ia32'
      ? `protoc-${PROTOC_VERSION}-win32.zip`
      : `protoc-${PROTOC_VERSION}-win64.zip`;
  }
  if (process.platform === 'darwin') {
    if (process.arch === 'arm64') return `protoc-${PROTOC_VERSION}-osx-aarch_64.zip`;
    if (process.arch === 'x64') return `protoc-${PROTOC_VERSION}-osx-x86_64.zip`;
  }
  if (process.platform === 'linux') {
    if (process.arch === 'x64') return `protoc-${PROTOC_VERSION}-linux-x86_64.zip`;
    if (process.arch === 'arm64') return `protoc-${PROTOC_VERSION}-linux-aarch_64.zip`;
  }
  return null;
}

async function ensureProtocPath() {
  const existing = resolveProtocPath();
  if (existing) return existing;

  const archiveName = resolveProtocArchiveName();
  if (!archiveName) {
    throw new Error(
      `protoc not found in PATH or .nimi/local/protoc, and unsupported platform (${process.platform}/${process.arch}) for auto-download. Install protoc or set PROTOC_BINARY.`,
    );
  }

  const url = `https://github.com/protocolbuffers/protobuf/releases/download/v${PROTOC_VERSION}/${archiveName}`;
  console.log(`[build-rslib-server] protoc not found; downloading ${archiveName} into .nimi/local/protoc...`);

  mkdirSync(localProtocDir, { recursive: true });
  const zipPath = path.join(localProtocDir, archiveName);
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    writeFileSync(zipPath, bytes);

    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Expand-Archive -LiteralPath $env:NIMI_PROTOC_ZIP -DestinationPath $env:NIMI_PROTOC_DIR -Force',
        ],
        {
          env: {
            ...process.env,
            NIMI_PROTOC_ZIP: zipPath,
            NIMI_PROTOC_DIR: localProtocDir,
          },
          stdio: 'inherit',
        },
      );
    } else {
      execFileSync('unzip', ['-qo', zipPath, '-d', localProtocDir], { stdio: 'inherit' });
      if (existsSync(localProtocBin)) {
        chmodSync(localProtocBin, 0o755);
      }
    }
  } catch (error) {
    throw new Error(
      `Failed to bootstrap protoc from ${url}: ${error instanceof Error ? error.message : String(error)}. Install protoc on PATH or set PROTOC_BINARY.`,
    );
  } finally {
    rmSync(zipPath, { force: true });
  }

  if (!existsSync(localProtocBin)) {
    throw new Error(`Expected extracted protoc binary at ${localProtocBin}`);
  }
  console.log(`[build-rslib-server] Ready protoc at ${localProtocBin}`);
  return localProtocBin;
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

if (ifMissing && !force && !runTest) {
  if (existsSync(stagedBin)) {
    console.log(`[build-rslib-server] Sidecar binary already present: ${stagedBin}`);
    process.exit(0);
  }
  if (existsSync(targetBin)) {
    mkdirSync(distRustDir, { recursive: true });
    copyFileSync(targetBin, stagedBin);
    console.log(
      `[build-rslib-server] Staged existing ${stagedBin} (${statSync(stagedBin).size.toLocaleString()} bytes)`,
    );
    process.exit(0);
  }
}

ensureBuildPrereqs();

const mustBuild = needsRebuild();
const env = { ...process.env };
if (runTest || mustBuild) {
  const protocPath = await ensureProtocPath();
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

if (mustBuild) {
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
