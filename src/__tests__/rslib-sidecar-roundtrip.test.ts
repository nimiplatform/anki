// @vitest-environment node
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());
const exeName = process.platform === 'win32' ? 'nimi-anki-server.exe' : 'nimi-anki-server';

function findSidecarBinary(): string | null {
  for (const candidate of [
    path.join(repoRoot, 'dist-rust', exeName),
    path.join(repoRoot, 'target', 'release', exeName),
    path.join(repoRoot, 'target', 'debug', exeName),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function ensureSidecarBinary(): string {
  const existing = findSidecarBinary();
  if (existing) return existing;
  execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'build-rslib-server.mjs'), '--if-missing'],
    {
      cwd: repoRoot,
      stdio: 'inherit',
    },
  );
  const built = findSidecarBinary();
  if (!built) {
    throw new Error(`Expected compiled ${exeName} binary after running build-rslib-server.mjs --if-missing`);
  }
  return built;
}

async function launchSidecar(binPath: string, dataDir: string, token: string): Promise<{
  child: ChildProcess;
  origin: string;
}> {
  const child = spawn(binPath, ['--port', '0', '--data-dir', dataDir, '--token', token], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`Timeout starting sidecar: ${err}`)), 15000);
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      const m = /NIMI_ANKI_READY\s+port=(\d+)/u.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Sidecar exited early (${String(code)}): ${err}`));
    });
  });
  return { child, origin: `http://127.0.0.1:${port}` };
}

async function stopSidecar(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => resolve(), 2000);
  });
}

describe('Real upstream Anki rslib HTTP sidecar L4 round-trip', () => {
  let binPath = '';

  beforeAll(() => {
    binPath = ensureSidecarBinary();
  }, 15 * 60_000);

  it('creates decks & notes, studies with FSRS-6, persists SQLite revlog, exports .apkg, and re-imports into a clean profile', async () => {
    expect(binPath, 'Expected compiled nimi-anki-server binary').toBeTruthy();

    const dirA = mkdtempSync(path.join(os.tmpdir(), 'nimi-anki-a-'));
    const dirB = mkdtempSync(path.join(os.tmpdir(), 'nimi-anki-b-'));
    const tokenA = 'token-profile-a';
    const tokenB = 'token-profile-b';

    const srvA = await launchSidecar(binPath, dirA, tokenA);
    let srvB: { child: ChildProcess; origin: string } | null = null;
    try {
      const apiA = async (urlPath: string, init: RequestInit = {}) => {
        const res = await fetch(`${srvA.origin}${urlPath}`, {
          ...init,
          headers: { 'x-nimi-anki-token': tokenA, ...(init.headers || {}) },
        });
        expect(res.ok, `${urlPath} -> ${res.status}`).toBe(true);
        return res;
      };

      const health = (await (await fetch(`${srvA.origin}/health`)).json()) as {
        engine: string;
        fsrsVersion: string;
        fsrsEnabled: boolean;
      };
      expect(health.engine).toBe('anki-rslib');
      expect(health.fsrsVersion).toBe('6.6.2');
      expect(health.fsrsEnabled).toBe(true);

      // 1. Create deck + Basic & Cloze notes
      const deckRes = (await (
        await apiA('/api/decks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'L4::SpacedRepetition' }),
        })
      ).json()) as { deck: { id: number; name: string } };

      await apiA('/api/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deckId: deckRes.deck.id,
          notetypeName: 'Basic',
          fields: ['What algorithm schedules Anki cards here?', 'Official upstream FSRS-6 (fsrs 6.6.2)'],
          tags: ['l4-test'],
        }),
      });
      await apiA('/api/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deckId: deckRes.deck.id,
          notetypeName: 'Cloze',
          fields: ['Anki stores decks in {{c1::SQLite}} and exchanges {{c2::.apkg}} archives.', 'Real rslib'],
          tags: ['l4-test'],
        }),
      });

      // 2. Fetch next card and rate Easy (4) via real upstream rslib FSRS-6
      const nextStudy = (await (await apiA(`/api/study/next?deckId=${deckRes.deck.id}`)).json()) as {
        card: { cardId: number; buttonLabels: { easy: string } };
      };
      expect(nextStudy.card).not.toBeNull();
      expect(nextStudy.card.buttonLabels.easy.length).toBeGreaterThan(0);

      const answered = (await (
        await apiA('/api/study/answer', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cardId: nextStudy.card.cardId, rating: 4, elapsedMs: 2500 }),
        })
      ).json()) as {
        card: { reps: number; interval: number; memoryState: { stability: number; difficulty: number } };
        totalRevlogs: number;
      };
      expect(answered.card.reps).toBe(1);
      expect(answered.card.interval).toBeGreaterThanOrEqual(1);
      expect(answered.card.memoryState.stability).toBeGreaterThan(0);
      expect(answered.totalRevlogs).toBe(1);

      // Verify revlog endpoint returns persisted SQLite review entry
      const revlog = (await (await apiA('/api/revlog?limit=20')).json()) as {
        rows: { cardId: number; ease: number }[];
      };
      expect(revlog.rows).toHaveLength(1);
      expect(revlog.rows[0]!.ease).toBe(4);

      // 3. Export real .apkg archive with scheduling preserved
      const apkgRes = await apiA('/api/apkg/export?deckName=L4::SpacedRepetition&withScheduling=true');
      const apkgBytes = new Uint8Array(await apkgRes.arrayBuffer());
      expect(Array.from(apkgBytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
      expect(apkgBytes.byteLength).toBeGreaterThan(500);

      // 4. Launch a brand-new completely clean profile B & import exported .apkg!
      srvB = await launchSidecar(binPath, dirB, tokenB);
      const importRes = await fetch(`${srvB.origin}/api/apkg/import?withScheduling=true`, {
        method: 'POST',
        headers: {
          'x-nimi-anki-token': tokenB,
          'content-type': 'application/octet-stream',
        },
        body: apkgBytes,
      });
      expect(importRes.ok).toBe(true);
      const importJson = (await importRes.json()) as {
        importLog: { addedNotes: number };
        overview: { totalNotes: number; totalCards: number };
      };
      expect(importJson.importLog.addedNotes).toBe(2);
      expect(importJson.overview.totalNotes).toBe(2);
      expect(importJson.overview.totalCards).toBe(3);

      // 5. Verify reviewed card kept exact reps, FSRS interval, stability & difficulty!
      const cardsRes = await fetch(`${srvB.origin}/api/cards?query=${encodeURIComponent('deck:"L4::SpacedRepetition"')}`, {
        headers: { 'x-nimi-anki-token': tokenB },
      });
      const cardsJson = (await cardsRes.json()) as {
        cards: {
          reps: number;
          interval: number;
          memoryState: { stability: number; difficulty: number } | null;
        }[];
      };
      expect(cardsJson.cards).toHaveLength(3);
      const reviewed = cardsJson.cards.find((c) => c.reps === 1);
      expect(reviewed).toBeDefined();
      expect(reviewed!.interval).toBe(answered.card.interval);
      expect(reviewed!.memoryState).not.toBeNull();
      expect(reviewed!.memoryState!.stability).toBeCloseTo(answered.card.memoryState.stability, 1);
      expect(reviewed!.memoryState!.difficulty).toBeCloseTo(answered.card.memoryState.difficulty, 1);
    } finally {
      await stopSidecar(srvA.child);
      if (srvB) await stopSidecar(srvB.child);
      rmSync(dirA, { recursive: true, force: true });
      rmSync(dirB, { recursive: true, force: true });
    }
  }, 30_000);
});
