import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const rel of ['dist/renderer', 'dist-electron', 'dist-electron-package']) {
  rmSync(path.join(appRoot, rel), { recursive: true, force: true });
}
