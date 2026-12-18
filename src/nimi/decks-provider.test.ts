import { describe, expect, it, vi } from 'vitest';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { createSeedWorkspace } from '@/core/seedData';
import type { AnkiWorkspaceState } from '@/core/types';
import {
  ANKI_INTEGRATION_ID,
  ANKI_INTEGRATION_OPERATIONS,
  DECKS_ADD_CARDS_OP,
  DECKS_LIST_OP,
  dispatchAnkiIntegrationOperation,
  serveAnkiIntegrationScope,
  type AnkiWorkspaceStoreAdapter,
  type DecksAddCardsOutput,
  type DecksListOutput,
} from './decks-provider';

function createMemoryStore(initial: AnkiWorkspaceState): AnkiWorkspaceStoreAdapter {
  let current = initial;
  return {
    readState: () => current,
    writeState: (next) => {
      current = next;
    },
  };
}

describe('Anki Cross-App Integration Provider (io.github.nimiplatform.anki.decks.v1)', () => {
  it('declares decks.list and decks.add_cards with retryPolicy none and supportsCancel false', () => {
    expect(ANKI_INTEGRATION_ID).toBe('io.github.nimiplatform.anki.decks.v1');
    expect(ANKI_INTEGRATION_OPERATIONS).toHaveLength(2);

    const listOp = ANKI_INTEGRATION_OPERATIONS.find((o) => o.name === DECKS_LIST_OP);
    const addOp = ANKI_INTEGRATION_OPERATIONS.find((o) => o.name === DECKS_ADD_CARDS_OP);
    expect(listOp).toBeDefined();
    expect(addOp).toBeDefined();

    for (const op of ANKI_INTEGRATION_OPERATIONS) {
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
    }
    expect(listOp?.effect).toBe('read');
    expect(addOp?.effect).toBe('write');
  });

  it('lists local decks with FSRS counts and filters by search query', () => {
    const store = createMemoryStore(createSeedWorkspace(new Date('2026-12-18T12:00:00Z')));
    const all = dispatchAnkiIntegrationOperation(
      store,
      DECKS_LIST_OP,
      JSON.stringify({}),
      new Date('2026-12-18T12:00:00Z'),
    ) as DecksListOutput;

    expect(all.totalDecks).toBe(4);
    expect(all.totalCards).toBe(18);

    const filtered = dispatchAnkiIntegrationOperation(
      store,
      DECKS_LIST_OP,
      JSON.stringify({ search: 'Japanese' }),
      new Date('2026-12-18T12:00:00Z'),
    ) as DecksListOutput;
    expect(filtered.totalDecks).toBe(1);
    expect(filtered.decks[0].name).toBe('Languages::Japanese N3');
    expect(filtered.decks[0].totalCards).toBe(5);
  });

  it('adds Basic and multi-Cloze cards via decks.add_cards and creates decks on demand', () => {
    const store = createMemoryStore(createSeedWorkspace(new Date('2026-12-18T12:00:00Z')));

    const added = dispatchAnkiIntegrationOperation(
      store,
      DECKS_ADD_CARDS_OP,
      JSON.stringify({
        deckName: 'Languages::Spanish B2',
        cards: [
          {
            type: 'basic',
            front: '¿Qué significa "aprovechar"?',
            back: 'To take advantage of / make the most of',
            tags: ['spanish', 'verbs'],
          },
          {
            type: 'cloze',
            front: 'El subjuntivo se usa tras {{c1::ojalá}} y {{c2::dudar que}}.',
            back: 'Wishes and doubt trigger subjunctive.',
            tags: ['spanish', 'grammar'],
          },
        ],
      }),
    ) as DecksAddCardsOutput;

    expect(added.createdDeck).toBe(true);
    expect(added.deckName).toBe('Languages::Spanish B2');
    // 1 basic + 2 cloze cards (c1 and c2) = 3 cards
    expect(added.addedCount).toBe(3);
    expect(added.totalDeckCards).toBe(3);
    expect(store.readState().decks).toHaveLength(5);
    expect(store.readState().cards).toHaveLength(21);
  });

  it('registers, serves poll calls, completes, and unregisters cleanly via serveAnkiIntegrationScope', async () => {
    const store = createMemoryStore(createSeedWorkspace(new Date('2026-12-18T12:00:00Z')));
    const controller = new AbortController();
    let pollCount = 0;

    const completeProvider = vi.fn().mockImplementation(async () => {
      controller.abort();
    });
    const unregisterProvider = vi.fn().mockResolvedValue(undefined);
    const registerProvider = vi.fn().mockResolvedValue({
      targetRef: 'target_anki_1',
    });

    const provider = {
      registerProvider,
      unregisterProvider,
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call_1',
                targetRef: 'target_anki_1',
                operation: DECKS_LIST_OP,
                inputJson: '{"search":"Neuroanatomy"}',
              },
            ],
          };
        }
        return { calls: [] };
      }),
      completeProvider,
    } as unknown as NimiAppIntegrationProvider;

    await serveAnkiIntegrationScope(provider, store, controller.signal);

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: ANKI_INTEGRATION_ID,
      }),
    );
    expect(completeProvider).toHaveBeenCalledTimes(1);
    const callArg = completeProvider.mock.calls[0][0];
    expect(callArg.errorCode).toBe('');
    const resultPayload = JSON.parse(callArg.resultJson) as DecksListOutput;
    expect(resultPayload.decks[0].name).toBe('Medicine::Neuroanatomy');
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target_anki_1' });
  });
});
