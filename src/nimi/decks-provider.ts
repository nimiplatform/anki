import {
  getNimiShell,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { createCardsFromNoteDraft, extractClozeIndices, normalizeTags } from '@/core/cloze';
import { computeDeckCounts, normalizeDeckName } from '@/core/deckTree';
import { loadAnkiWorkspace, saveAnkiWorkspace } from '@/core/storage';
import type { AnkiWorkspaceState, CardType, Deck, Flashcard } from '@/core/types';

export const ANKI_INTEGRATION_ID = 'io.github.nimiplatform.anki.decks.v1';
export const ANKI_INTEGRATION_DISPLAY_NAME = 'Anki · Spaced Repetition Decks & Cards';
export const DECKS_LIST_OP = 'decks.list';
export const DECKS_ADD_CARDS_OP = 'decks.add_cards';

export interface DecksListInput {
  readonly search?: string;
  readonly limit?: number;
}

export interface DecksListOutput {
  readonly totalDecks: number;
  readonly returnedDecks: number;
  readonly totalCards: number;
  readonly decks: readonly {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly totalCards: number;
    readonly newCards: number;
    readonly learningCards: number;
    readonly dueCards: number;
    readonly suspendedCards: number;
  }[];
}

export interface DecksAddCardsItemInput {
  readonly type?: CardType;
  readonly front: string;
  readonly back?: string;
  readonly tags?: readonly string[];
  readonly mnemonic?: string;
}

export interface DecksAddCardsInput {
  readonly deckId?: string;
  readonly deckName?: string;
  readonly cards: readonly DecksAddCardsItemInput[];
}

export interface DecksAddCardsOutput {
  readonly deckId: string;
  readonly deckName: string;
  readonly createdDeck: boolean;
  readonly addedCount: number;
  readonly totalDeckCards: number;
  readonly cards: readonly {
    readonly id: string;
    readonly type: CardType;
    readonly front: string;
    readonly back: string;
    readonly tags: readonly string[];
    readonly mnemonic: string | null;
  }[];
}

const DECKS_LIST_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    search: { type: 'string', maxLength: 128 },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
  },
});

const DECKS_LIST_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    totalDecks: { type: 'integer' },
    returnedDecks: { type: 'integer' },
    totalCards: { type: 'integer' },
    decks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          totalCards: { type: 'integer' },
          newCards: { type: 'integer' },
          learningCards: { type: 'integer' },
          dueCards: { type: 'integer' },
          suspendedCards: { type: 'integer' },
        },
        required: [
          'id',
          'name',
          'description',
          'totalCards',
          'newCards',
          'learningCards',
          'dueCards',
          'suspendedCards',
        ],
      },
    },
  },
  required: ['totalDecks', 'returnedDecks', 'totalCards', 'decks'],
});

const DECKS_ADD_CARDS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    deckId: { type: 'string', maxLength: 128 },
    deckName: { type: 'string', maxLength: 160 },
    cards: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: { type: 'string', enum: ['basic', 'reversed', 'cloze'] },
          front: { type: 'string', minLength: 1, maxLength: 2000 },
          back: { type: 'string', maxLength: 4000 },
          tags: {
            type: 'array',
            items: { type: 'string', maxLength: 64 },
            maxItems: 20,
          },
          mnemonic: { type: 'string', maxLength: 1000 },
        },
        required: ['front'],
      },
    },
  },
  required: ['cards'],
});

const DECKS_ADD_CARDS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    deckId: { type: 'string' },
    deckName: { type: 'string' },
    createdDeck: { type: 'boolean' },
    addedCount: { type: 'integer' },
    totalDeckCards: { type: 'integer' },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          type: { type: 'string' },
          front: { type: 'string' },
          back: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          mnemonic: { type: ['string', 'null'] },
        },
        required: ['id', 'type', 'front', 'back', 'tags', 'mnemonic'],
      },
    },
  },
  required: ['deckId', 'deckName', 'createdDeck', 'addedCount', 'totalDeckCards', 'cards'],
});

export const ANKI_INTEGRATION_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: DECKS_LIST_OP,
      displayName: 'List local Anki decks and FSRS counts',
      description:
        'Return local Anki hierarchical decks with total, new, learning, due, and suspended card counts.',
      inputSchemaJson: DECKS_LIST_INPUT_SCHEMA,
      outputSchemaJson: DECKS_LIST_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: DECKS_ADD_CARDS_OP,
      displayName: 'Add flashcards to a local Anki deck',
      description:
        'Insert one or more Basic, Reversed, or Cloze flashcards into an existing or newly created Anki deck with FSRS scheduling initialized.',
      inputSchemaJson: DECKS_ADD_CARDS_INPUT_SCHEMA,
      outputSchemaJson: DECKS_ADD_CARDS_OUTPUT_SCHEMA,
      effect: 'write',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export interface AnkiWorkspaceStoreAdapter {
  readonly readState: () => AnkiWorkspaceState;
  readonly writeState: (next: AnkiWorkspaceState) => void;
}

export function selectDecksListSnapshot(
  state: AnkiWorkspaceState,
  filter: DecksListInput = {},
  now: Date = new Date(),
): DecksListOutput {
  const searchNeedle = filter.search?.trim().toLowerCase() ?? '';
  const limit =
    typeof filter.limit === 'number' && Number.isFinite(filter.limit) && filter.limit > 0
      ? Math.min(200, Math.floor(filter.limit))
      : 100;

  const matchedDecks = state.decks.filter((deck) => {
    if (!searchNeedle) return true;
    const hay = `${deck.name} ${deck.description}`.toLowerCase();
    return hay.includes(searchNeedle);
  });

  const sliced = matchedDecks.slice(0, limit);

  return {
    totalDecks: matchedDecks.length,
    returnedDecks: sliced.length,
    totalCards: state.cards.length,
    decks: sliced.map((deck) => {
      const deckCards = state.cards.filter((c) => c.deckId === deck.id);
      const counts = computeDeckCounts(deckCards, now);
      return {
        id: deck.id,
        name: deck.name,
        description: deck.description,
        totalCards: counts.totalCount,
        newCards: counts.newCount,
        learningCards: counts.learningCount,
        dueCards: counts.dueTotal,
        suspendedCards: counts.suspendedCount,
      };
    }),
  };
}

export function applyDecksAddCards(
  store: AnkiWorkspaceStoreAdapter,
  input: DecksAddCardsInput,
  now: Date = new Date(),
): DecksAddCardsOutput {
  if (!Array.isArray(input.cards) || input.cards.length === 0) {
    throw new Error('ANKI_INVALID_INPUT');
  }
  if (input.cards.length > 50) {
    throw new Error('ANKI_TOO_MANY_CARDS');
  }

  const state = store.readState();
  let targetDeck: Deck | undefined;
  let createdDeck = false;
  let nextDecks = [...state.decks];

  if (typeof input.deckId === 'string' && input.deckId.trim()) {
    targetDeck = nextDecks.find((d) => d.id === input.deckId!.trim());
  }
  if (!targetDeck && typeof input.deckName === 'string' && input.deckName.trim()) {
    const normalized = normalizeDeckName(input.deckName);
    targetDeck = nextDecks.find(
      (d) => d.name.toLowerCase() === normalized.toLowerCase(),
    );
    if (!targetDeck && normalized) {
      targetDeck = {
        id: `deck_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
        name: normalized,
        description: 'Created via cross-app Anki integration',
        dailyNewLimit: 20,
        dailyReviewLimit: 200,
        createdAt: now.toISOString(),
      };
      nextDecks.push(targetDeck);
      createdDeck = true;
    }
  }
  if (!targetDeck) {
    targetDeck = nextDecks[0];
    if (!targetDeck) {
      targetDeck = {
        id: `deck_${now.getTime()}_default`,
        name: 'Inbox::Shared Cards',
        description: 'Default deck created via cross-app Anki integration',
        dailyNewLimit: 20,
        dailyReviewLimit: 200,
        createdAt: now.toISOString(),
      };
      nextDecks = [targetDeck];
      createdDeck = true;
    }
  }

  const createdCards: Flashcard[] = [];
  for (const item of input.cards) {
    if (!item || typeof item !== 'object') continue;
    const front = typeof item.front === 'string' ? item.front.trim() : '';
    const back = typeof item.back === 'string' ? item.back.trim() : '';
    if (!front) continue;

    const inferredType: CardType =
      item.type === 'basic' || item.type === 'reversed' || item.type === 'cloze'
        ? item.type
        : extractClozeIndices(front).length > 0
          ? 'cloze'
          : 'basic';

    const generated = createCardsFromNoteDraft(
      {
        deckId: targetDeck.id,
        type: inferredType,
        front,
        back: back || (inferredType === 'cloze' ? '' : front),
        tags: Array.isArray(item.tags) ? normalizeTags(item.tags) : [],
        mnemonic: typeof item.mnemonic === 'string' ? item.mnemonic : undefined,
      },
      now,
    );
    createdCards.push(...generated);
  }

  if (createdCards.length === 0) {
    throw new Error('ANKI_INVALID_INPUT');
  }

  const nextState: AnkiWorkspaceState = {
    ...state,
    decks: nextDecks,
    cards: [...state.cards, ...createdCards],
  };
  store.writeState(nextState);

  const totalDeckCards = nextState.cards.filter(
    (c) => c.deckId === targetDeck!.id,
  ).length;

  return {
    deckId: targetDeck.id,
    deckName: targetDeck.name,
    createdDeck,
    addedCount: createdCards.length,
    totalDeckCards,
    cards: createdCards.map((c) => ({
      id: c.id,
      type: c.type,
      front: c.front,
      back: c.back,
      tags: c.tags,
      mnemonic: c.mnemonic ?? null,
    })),
  };
}

export function dispatchAnkiIntegrationOperation(
  store: AnkiWorkspaceStoreAdapter,
  operation: string,
  inputJson: string,
  now: Date = new Date(),
): unknown {
  let parsed: unknown = {};
  if (inputJson && inputJson.trim()) {
    try {
      parsed = JSON.parse(inputJson);
    } catch {
      throw new Error('ANKI_INVALID_INPUT');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ANKI_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === DECKS_LIST_OP) {
    return selectDecksListSnapshot(
      store.readState(),
      {
        search: typeof obj.search === 'string' ? obj.search : undefined,
        limit: typeof obj.limit === 'number' ? obj.limit : undefined,
      },
      now,
    );
  }

  if (operation === DECKS_ADD_CARDS_OP) {
    if (!Array.isArray(obj.cards)) {
      throw new Error('ANKI_INVALID_INPUT');
    }
    return applyDecksAddCards(
      store,
      {
        deckId: typeof obj.deckId === 'string' ? obj.deckId : undefined,
        deckName: typeof obj.deckName === 'string' ? obj.deckName : undefined,
        cards: obj.cards as DecksAddCardsItemInput[],
      },
      now,
    );
  }

  throw new Error('ANKI_UNSUPPORTED_OPERATION');
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveAnkiIntegrationProvider(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * On-demand runtime check helper for integration setup, intentionally omitting `action`
 * (since `NimiRequireRuntimeAction` does not include an integration action).
 */
export async function requireAnkiIntegrationRuntime(options: {
  readonly silent?: boolean;
  readonly signal?: AbortSignal;
} = {}): Promise<NimiRequireRuntimeResult> {
  return requireNimiRuntime({
    feature: 'Anki Decks Integration',
    ...(options.silent !== undefined ? { silent: options.silent } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function serveAnkiIntegrationScope(
  provider: NimiAppIntegrationProvider,
  store: AnkiWorkspaceStoreAdapter,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: ANKI_INTEGRATION_ID,
    displayName: ANKI_INTEGRATION_DISPLAY_NAME,
    skill:
      'List local Anki spaced-repetition decks with FSRS due counts and add Basic, Reversed, or Cloze flashcards into decks.',
    operations: [...ANKI_INTEGRATION_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25_000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('ANKI_TARGET_MISMATCH');
          }
          const payload = dispatchAnkiIntegrationOperation(
            store,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^ANKI_[A-Z_]+$/u.test(cause.message)
              ? cause.message
              : 'ANKI_OPERATION_FAILED';
        }

        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Passively attaches to `<nimi-shell>` and registers `io.github.nimiplatform.anki.decks.v1`
 * whenever a connected Runtime scope provides `scope.client.integration`.
 */
export function attachAnkiIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly store?: AnkiWorkspaceStoreAdapter;
  } = {},
): () => void {
  const store: AnkiWorkspaceStoreAdapter = options.store ?? {
    readState: () => loadAnkiWorkspace(),
    writeState: (next) => saveAnkiWorkspace(next),
  };

  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveAnkiIntegrationProvider(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveAnkiIntegrationScope(provider, store, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
