import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import {
  applySessionSnapshotTransition,
  getAccountEpoch,
  getActiveViewKey,
  registerActiveNimiOperation,
  resetLifecycleStateForTests,
  setRequireRuntimeOverride,
  type NimiRequireRuntimeResult,
} from '../runtime';
import { parseGeneratedCards, runFlashcardTutor } from '../tutor';

function makeSnapshot(
  overrides: {
    revoked?: boolean;
    viewKey?: string | null;
    identityStatus?: 'signed-in' | 'signed-out';
  } = {},
): Pick<NimiAppSessionSnapshot, 'revoked' | 'view' | 'identity'> {
  const viewKey = overrides.viewKey === undefined ? 'view-a' : overrides.viewKey;
  const identityStatus = overrides.identityStatus ?? 'signed-in';
  const ac = new AbortController();
  return {
    revoked: overrides.revoked ?? false,
    view: viewKey ? ({ viewKey, scope: null } as unknown as NimiAppSessionSnapshot['view']) : null,
    identity:
      identityStatus === 'signed-out'
        ? { status: 'signed-out' }
        : ({
            status: 'signed-in',
            user: { displayName: 'Student', accountId: 'acc-a' },
            viewKey: viewKey ?? 'view-a',
            signal: ac.signal,
          } as unknown as NimiAppSessionSnapshot['identity']),
  };
}

describe('Anki App Shell 0.28.0 lifecycle & AI Tutor isolation', () => {
  beforeEach(() => {
    resetLifecycleStateForTests();
  });

  it('preserves accountEpoch when snapshot.view becomes null during transient disconnect', () => {
    const onReset = vi.fn();
    applySessionSnapshotTransition(makeSnapshot(), { onSessionReset: onReset });
    expect(getActiveViewKey()).toBe('view-a');

    const res = applySessionSnapshotTransition(makeSnapshot({ viewKey: null, revoked: false }), {
      onSessionReset: onReset,
    });
    expect(res).toBeNull();
    expect(getAccountEpoch()).toBe(0);
    expect(onReset).not.toHaveBeenCalled();
  });

  it('aborts active AI tutor calls and increments accountEpoch on revocation or account switch', async () => {
    const cancelSpy = vi.fn(async () => {});
    let markStarted!: () => void;
    const started = new Promise<void>((r) => { markStarted = r; });
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });

    const ac = new AbortController();
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'view-a',
        signal: ac.signal,
        features: { modelSettings: true, localAgents: false, agentManagement: false },
        client: {
          ai: {
            text: {
              streamTurn: vi.fn(async () => ({
                cancel: cancelSpy,
                async *[Symbol.asyncIterator]() {
                  markStarted();
                  await wait;
                  yield { type: 'delta', text: '{"cards":[{"notetypeName":"Basic","front":"Q","back":"A"}]}' };
                },
              })),
            },
          },
        },
      },
    }) as unknown as NimiRequireRuntimeResult);

    const pending = runFlashcardTutor('generate', 'Cellular respiration produces ATP');
    await started;

    const opCancel = vi.fn();
    registerActiveNimiOperation(opCancel);

    applySessionSnapshotTransition(makeSnapshot({ revoked: true, viewKey: null }));
    release();

    const result = await pending;
    expect(result).toEqual({ status: 'stale' });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(opCancel).toHaveBeenCalledTimes(1);
    expect(getAccountEpoch()).toBe(1);
  });

  it('parses Basic and Cloze flashcards from JSON', () => {
    const parsed = parseGeneratedCards(
      '{"cards":[{"notetypeName":"Cloze","front":"FSRS tracks {{c1::stability}}","back":"fsrs-rs","tags":["srs"]}]}',
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.notetypeName).toBe('Cloze');
  });
});
