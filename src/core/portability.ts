import { createCardsFromNoteDraft, extractClozeIndices, normalizeTags } from './cloze';
import { normalizeDeckName } from './deckTree';
import { createInitialFsrsState, DEFAULT_FSRS_CONFIG } from './fsrs';
import type {
  AnkiWorkspaceState,
  CardType,
  Deck,
  Flashcard,
  FsrsCardState,
  ReviewLog,
} from './types';

export interface ImportedCollectionPayload {
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly reviewLogs: readonly ReviewLog[];
  readonly importedDeckCount: number;
  readonly importedCardCount: number;
}

function escapeTsvField(value: string): string {
  return value.replace(/\r?\n/gu, '\\n').replace(/\t/gu, '    ');
}

function unescapeTsvField(value: string): string {
  return value.replace(/\\n/gu, '\n').trim();
}

function escapeCsvField(value: string): string {
  const needsQuotes = /[",\r\n]/u.test(value);
  const escaped = value.replace(/"/gu, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

/**
 * Exports decks & cards to authentic Anki-compatible TSV (`#separator:tab`).
 */
export function exportDeckAsTsv(
  decks: readonly Deck[],
  cards: readonly Flashcard[],
  deckFilterId?: string | null,
): string {
  const deckMap = new Map(decks.map((d) => [d.id, d.name]));
  const targetCards = deckFilterId
    ? cards.filter((c) => c.deckId === deckFilterId)
    : cards;

  const lines: string[] = [
    '#separator:tab',
    '#html:false',
    '#columns:Front\tBack\tTags\tType\tDeck\tMnemonic',
  ];

  for (const card of targetCards) {
    const deckName = deckMap.get(card.deckId) ?? 'Default';
    lines.push(
      [
        escapeTsvField(card.front),
        escapeTsvField(card.back),
        escapeTsvField(card.tags.join(' ')),
        card.type,
        escapeTsvField(deckName),
        escapeTsvField(card.mnemonic ?? ''),
      ].join('\t'),
    );
  }

  return lines.join('\n');
}

/**
 * Exports decks & cards to RFC-4180 CSV.
 */
export function exportDeckAsCsv(
  decks: readonly Deck[],
  cards: readonly Flashcard[],
  deckFilterId?: string | null,
): string {
  const deckMap = new Map(decks.map((d) => [d.id, d.name]));
  const targetCards = deckFilterId
    ? cards.filter((c) => c.deckId === deckFilterId)
    : cards;

  const lines: string[] = ['Front,Back,Tags,Type,Deck,Mnemonic'];
  for (const card of targetCards) {
    const deckName = deckMap.get(card.deckId) ?? 'Default';
    lines.push(
      [
        escapeCsvField(card.front),
        escapeCsvField(card.back),
        escapeCsvField(card.tags.join(' ')),
        escapeCsvField(card.type),
        escapeCsvField(deckName),
        escapeCsvField(card.mnemonic ?? ''),
      ].join(','),
    );
  }
  return lines.join('\n');
}

/**
 * Exports full lossless JSON snapshot including FSRS scheduling states and review logs.
 */
export function exportCollectionAsJson(
  state: AnkiWorkspaceState,
  deckFilterId?: string | null,
): string {
  const decks = deckFilterId
    ? state.decks.filter((d) => d.id === deckFilterId)
    : state.decks;
  const deckIds = new Set(decks.map((d) => d.id));
  const cards = state.cards.filter((c) => deckIds.has(c.deckId));
  const cardIds = new Set(cards.map((c) => c.id));
  const reviewLogs = state.reviewLogs.filter((r) => cardIds.has(r.cardId));

  return JSON.stringify(
    {
      format: 'anki-nimi-json-v1',
      exportedAt: new Date().toISOString(),
      fsrsConfig: state.fsrsConfig,
      decks,
      cards,
      reviewLogs,
    },
    null,
    2,
  );
}

function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function inferCardType(rawType: string | undefined, front: string): CardType {
  const norm = (rawType ?? '').trim().toLowerCase();
  if (norm === 'cloze') return 'cloze';
  if (norm === 'reversed' || norm === 'reverse') return 'reversed';
  if (norm === 'basic') return 'basic';
  return extractClozeIndices(front).length > 0 ? 'cloze' : 'basic';
}

function ensureDeckByName(
  existingDecks: Deck[],
  deckNameRaw: string,
  now: Date,
): Deck {
  const name = normalizeDeckName(deckNameRaw) || 'Imported Deck';
  const existing = existingDecks.find(
    (d) => d.name.toLowerCase() === name.toLowerCase(),
  );
  if (existing) return existing;

  const created: Deck = {
    id: `deck_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    description: 'Imported deck',
    dailyNewLimit: 20,
    dailyReviewLimit: 200,
    createdAt: now.toISOString(),
  };
  existingDecks.push(created);
  return created;
}

/**
 * Imports Anki TSV (`Front\tBack[\tTags\tType\tDeck\tMnemonic]`) into existing decks/cards.
 */
export function importDeckFromTsv(
  rawTsv: string,
  existingDecks: readonly Deck[],
  defaultDeckName: string = 'Imported::TSV Deck',
  now: Date = new Date(),
): ImportedCollectionPayload {
  const decksCopy = [...existingDecks];
  const initialDeckCount = decksCopy.length;
  const importedCards: Flashcard[] = [];
  let headerDeckName = defaultDeckName;

  const rawLines = rawTsv.replace(/\r\n/gu, '\n').split('\n');
  let headerSkipped = false;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      const deckMeta = trimmed.match(/^#deck:(.+)$/iu);
      if (deckMeta?.[1]?.trim()) {
        headerDeckName = deckMeta[1].trim();
      }
      continue;
    }

    const cols = line.split('\t').map(unescapeTsvField);
    if (
      !headerSkipped &&
      cols[0]?.toLowerCase() === 'front' &&
      cols[1]?.toLowerCase() === 'back'
    ) {
      headerSkipped = true;
      continue;
    }
    headerSkipped = true;

    const front = cols[0] ?? '';
    const back = cols[1] ?? '';
    if (!front) continue;

    const tags = cols[2] ? normalizeTags(cols[2]) : [];
    const type = inferCardType(cols[3], front);
    const deckName = cols[4] || headerDeckName;
    const mnemonic = cols[5] || undefined;

    const deck = ensureDeckByName(decksCopy, deckName, now);
    const created = createCardsFromNoteDraft(
      {
        deckId: deck.id,
        type,
        front,
        back: back || (type === 'cloze' ? '' : front),
        tags,
        mnemonic,
      },
      now,
    );
    importedCards.push(...created);
  }

  return {
    decks: decksCopy,
    cards: importedCards,
    reviewLogs: [],
    importedDeckCount: decksCopy.length - initialDeckCount,
    importedCardCount: importedCards.length,
  };
}

/**
 * Imports CSV (`Front,Back[,Tags,Type,Deck,Mnemonic]`) into existing decks/cards.
 */
export function importDeckFromCsv(
  rawCsv: string,
  existingDecks: readonly Deck[],
  defaultDeckName: string = 'Imported::CSV Deck',
  now: Date = new Date(),
): ImportedCollectionPayload {
  const decksCopy = [...existingDecks];
  const initialDeckCount = decksCopy.length;
  const importedCards: Flashcard[] = [];

  const rows = parseCsvRows(rawCsv);
  let startIndex = 0;
  if (
    rows[0] &&
    rows[0][0]?.trim().toLowerCase() === 'front' &&
    rows[0][1]?.trim().toLowerCase() === 'back'
  ) {
    startIndex = 1;
  }

  for (let i = startIndex; i < rows.length; i += 1) {
    const cols = rows[i].map((c) => c.trim());
    const front = cols[0] ?? '';
    const back = cols[1] ?? '';
    if (!front) continue;

    const tags = cols[2] ? normalizeTags(cols[2]) : [];
    const type = inferCardType(cols[3], front);
    const deckName = cols[4] || defaultDeckName;
    const mnemonic = cols[5] || undefined;

    const deck = ensureDeckByName(decksCopy, deckName, now);
    const created = createCardsFromNoteDraft(
      {
        deckId: deck.id,
        type,
        front,
        back: back || (type === 'cloze' ? '' : front),
        tags,
        mnemonic,
      },
      now,
    );
    importedCards.push(...created);
  }

  return {
    decks: decksCopy,
    cards: importedCards,
    reviewLogs: [],
    importedDeckCount: decksCopy.length - initialDeckCount,
    importedCardCount: importedCards.length,
  };
}

function normalizeImportedFsrs(raw: unknown, now: Date): FsrsCardState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createInitialFsrsState(now);
  }
  const obj = raw as Record<string, unknown>;
  const validStates = new Set(['new', 'learning', 'review', 'relearning']);
  const state =
    typeof obj.state === 'string' && validStates.has(obj.state)
      ? (obj.state as FsrsCardState['state'])
      : 'new';
  return {
    state,
    stability: typeof obj.stability === 'number' && Number.isFinite(obj.stability) ? obj.stability : 0,
    difficulty: typeof obj.difficulty === 'number' && Number.isFinite(obj.difficulty) ? obj.difficulty : 0,
    elapsedDays: typeof obj.elapsedDays === 'number' && Number.isFinite(obj.elapsedDays) ? obj.elapsedDays : 0,
    scheduledDays: typeof obj.scheduledDays === 'number' && Number.isFinite(obj.scheduledDays) ? obj.scheduledDays : 0,
    reps: typeof obj.reps === 'number' && Number.isFinite(obj.reps) ? Math.max(0, Math.floor(obj.reps)) : 0,
    lapses: typeof obj.lapses === 'number' && Number.isFinite(obj.lapses) ? Math.max(0, Math.floor(obj.lapses)) : 0,
    learningStep: typeof obj.learningStep === 'number' && Number.isFinite(obj.learningStep) ? Math.max(0, Math.floor(obj.learningStep)) : 0,
    dueAt: typeof obj.dueAt === 'string' && !Number.isNaN(Date.parse(obj.dueAt)) ? obj.dueAt : now.toISOString(),
    lastReviewAt:
      typeof obj.lastReviewAt === 'string' && !Number.isNaN(Date.parse(obj.lastReviewAt))
        ? obj.lastReviewAt
        : null,
  };
}

/**
 * Imports full JSON collection (either our `anki-nimi-json-v1` export or simple `{ deckName, cards }` arrays).
 */
export function importCollectionFromJson(
  rawJson: string,
  existingDecks: readonly Deck[],
  defaultDeckName: string = 'Imported::JSON Deck',
  now: Date = new Date(),
):
  | ({ readonly ok: true } & ImportedCollectionPayload)
  | { readonly ok: false; readonly error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please check the file contents.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Expected a JSON object or card array.' };
  }

  const decksCopy = [...existingDecks];
  const initialDeckCount = decksCopy.length;
  const deckIdMap = new Map<string, string>();

  const obj = Array.isArray(parsed)
    ? { cards: parsed }
    : (parsed as Record<string, unknown>);

  const fallbackDeckName =
    typeof obj.deckName === 'string' && obj.deckName.trim()
      ? obj.deckName.trim()
      : defaultDeckName;

  if (Array.isArray(obj.decks)) {
    for (const rawDeck of obj.decks) {
      if (!rawDeck || typeof rawDeck !== 'object' || Array.isArray(rawDeck)) continue;
      const d = rawDeck as Record<string, unknown>;
      const name = typeof d.name === 'string' ? d.name : '';
      if (!name.trim()) continue;
      const resolved = ensureDeckByName(decksCopy, name, now);
      if (typeof d.id === 'string' && d.id.trim()) {
        deckIdMap.set(d.id, resolved.id);
      }
    }
  }

  const rawCards = Array.isArray(obj.cards) ? obj.cards : [];
  if (rawCards.length === 0) {
    return { ok: false, error: 'No flashcards found in the JSON payload.' };
  }

  const importedCards: Flashcard[] = [];
  const cardIdMap = new Map<string, string>();
  const timestamp = now.toISOString();

  for (const rawCard of rawCards) {
    if (!rawCard || typeof rawCard !== 'object' || Array.isArray(rawCard)) continue;
    const c = rawCard as Record<string, unknown>;
    const front = typeof c.front === 'string' ? c.front.trim() : '';
    const back = typeof c.back === 'string' ? c.back.trim() : '';
    if (!front) continue;

    let targetDeckId: string;
    if (typeof c.deckId === 'string' && deckIdMap.has(c.deckId)) {
      targetDeckId = deckIdMap.get(c.deckId)!;
    } else if (typeof c.deckName === 'string' && c.deckName.trim()) {
      targetDeckId = ensureDeckByName(decksCopy, c.deckName, now).id;
    } else if (typeof c.deckId === 'string' && decksCopy.some((d) => d.id === c.deckId)) {
      targetDeckId = c.deckId;
    } else {
      targetDeckId = ensureDeckByName(decksCopy, fallbackDeckName, now).id;
    }

    const type = inferCardType(typeof c.type === 'string' ? c.type : undefined, front);
    const tags = Array.isArray(c.tags)
      ? normalizeTags(c.tags.filter((t): t is string => typeof t === 'string'))
      : typeof c.tags === 'string'
        ? normalizeTags(c.tags)
        : [];
    const mnemonic = typeof c.mnemonic === 'string' && c.mnemonic.trim() ? c.mnemonic.trim() : undefined;

    if (c.fsrs && typeof c.fsrs === 'object') {
      const newId = `card_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
      if (typeof c.id === 'string') {
        cardIdMap.set(c.id, newId);
      }
      importedCards.push({
        id: newId,
        noteId:
          typeof c.noteId === 'string' && c.noteId.trim()
            ? c.noteId
            : `note_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
        deckId: targetDeckId,
        type,
        front,
        back,
        clozeIndex:
          type === 'cloze'
            ? typeof c.clozeIndex === 'number' && c.clozeIndex > 0
              ? Math.floor(c.clozeIndex)
              : extractClozeIndices(front)[0] ?? 1
            : undefined,
        direction:
          c.direction === 'forward' || c.direction === 'reverse'
            ? c.direction
            : undefined,
        tags,
        mnemonic,
        suspended: Boolean(c.suspended),
        fsrs: normalizeImportedFsrs(c.fsrs, now),
        createdAt:
          typeof c.createdAt === 'string' && !Number.isNaN(Date.parse(c.createdAt))
            ? c.createdAt
            : timestamp,
        updatedAt: timestamp,
      });
    } else {
      const generated = createCardsFromNoteDraft(
        {
          deckId: targetDeckId,
          type,
          front,
          back: back || (type === 'cloze' ? '' : front),
          tags,
          mnemonic,
        },
        now,
      );
      if (typeof c.id === 'string' && generated[0]) {
        cardIdMap.set(c.id, generated[0].id);
      }
      importedCards.push(...generated);
    }
  }

  const importedLogs: ReviewLog[] = [];
  if (Array.isArray(obj.reviewLogs)) {
    for (const rawLog of obj.reviewLogs) {
      if (!rawLog || typeof rawLog !== 'object' || Array.isArray(rawLog)) continue;
      const r = rawLog as Record<string, unknown>;
      const rating = r.rating;
      if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) continue;
      const mappedCardId =
        typeof r.cardId === 'string' ? cardIdMap.get(r.cardId) ?? r.cardId : '';
      const mappedDeckId =
        typeof r.deckId === 'string' ? deckIdMap.get(r.deckId) ?? r.deckId : '';
      if (!mappedCardId || !mappedDeckId) continue;

      importedLogs.push({
        id: `rev_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
        cardId: mappedCardId,
        deckId: mappedDeckId,
        rating,
        stateBefore: (r.stateBefore as ReviewLog['stateBefore']) ?? 'review',
        stateAfter: (r.stateAfter as ReviewLog['stateAfter']) ?? 'review',
        stabilityBefore: typeof r.stabilityBefore === 'number' ? r.stabilityBefore : 0,
        stabilityAfter: typeof r.stabilityAfter === 'number' ? r.stabilityAfter : 0,
        difficultyAfter: typeof r.difficultyAfter === 'number' ? r.difficultyAfter : 5,
        retrievability: typeof r.retrievability === 'number' ? r.retrievability : 0.9,
        scheduledDays: typeof r.scheduledDays === 'number' ? r.scheduledDays : 1,
        elapsedDays: typeof r.elapsedDays === 'number' ? r.elapsedDays : 1,
        reviewDurationMs: typeof r.reviewDurationMs === 'number' ? r.reviewDurationMs : 4000,
        reviewedAt:
          typeof r.reviewedAt === 'string' && !Number.isNaN(Date.parse(r.reviewedAt))
            ? r.reviewedAt
            : timestamp,
      });
    }
  }

  return {
    ok: true,
    decks: decksCopy,
    cards: importedCards,
    reviewLogs: importedLogs,
    importedDeckCount: decksCopy.length - initialDeckCount,
    importedCardCount: importedCards.length,
  };
}

export function normalizeFsrsConfig(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return DEFAULT_FSRS_CONFIG;
  }
  const obj = raw as Record<string, unknown>;
  const desiredRetention =
    typeof obj.desiredRetention === 'number' &&
    obj.desiredRetention >= 0.7 &&
    obj.desiredRetention <= 0.98
      ? Math.round(obj.desiredRetention * 100) / 100
      : DEFAULT_FSRS_CONFIG.desiredRetention;
  const maxIntervalDays =
    typeof obj.maxIntervalDays === 'number' && obj.maxIntervalDays >= 30
      ? Math.min(36500, Math.floor(obj.maxIntervalDays))
      : DEFAULT_FSRS_CONFIG.maxIntervalDays;

  return {
    ...DEFAULT_FSRS_CONFIG,
    desiredRetention,
    maxIntervalDays,
  };
}
