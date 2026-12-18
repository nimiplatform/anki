import { createInitialFsrsState } from './fsrs';
import type { Flashcard, NoteDraftInput } from './types';

const CLOZE_REGEX = /\{\{c(\d+)::([\s\S]*?)(?:::(.*?))?\}\}/gu;

export interface ClozeSegment {
  readonly kind: 'text' | 'blank' | 'revealed';
  readonly text: string;
  readonly hint?: string;
  readonly index?: number;
}

/**
 * Extracts sorted unique cloze indices (e.g., [1, 2]) from Anki cloze syntax:
 * `{{c1::answer}}` or `{{c1::answer::hint}}`.
 */
export function extractClozeIndices(text: string): number[] {
  const indices = new Set<number>();
  CLOZE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CLOZE_REGEX.exec(text)) !== null) {
    const idx = Number.parseInt(match[1], 10);
    if (Number.isFinite(idx) && idx > 0) {
      indices.add(idx);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

/**
 * Parses an Anki cloze template into XSS-safe typed display segments for a given cloze index.
 */
export function parseClozeSegments(
  text: string,
  activeIndex: number = 1,
  revealed: boolean = false,
): ClozeSegment[] {
  const segments: ClozeSegment[] = [];
  CLOZE_REGEX.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = CLOZE_REGEX.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({
        kind: 'text',
        text: text.slice(cursor, match.index),
      });
    }

    const index = Number.parseInt(match[1], 10);
    const answer = match[2] ?? '';
    const hint = match[3]?.trim() || undefined;

    if (index === activeIndex) {
      if (revealed) {
        segments.push({
          kind: 'revealed',
          text: answer,
          hint,
          index,
        });
      } else {
        segments.push({
          kind: 'blank',
          text: hint ? `[${hint}]` : '[...]',
          hint,
          index,
        });
      }
    } else {
      segments.push({
        kind: 'text',
        text: answer,
      });
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    segments.push({
      kind: 'text',
      text: text.slice(cursor),
    });
  }

  return segments;
}

/**
 * Renders the front prompt of a Cloze card as plain text.
 */
export function renderClozeFront(text: string, activeIndex: number = 1): string {
  return parseClozeSegments(text, activeIndex, false)
    .map((seg) => seg.text)
    .join('');
}

/**
 * Renders the revealed answer of a Cloze card as plain text.
 */
export function renderClozeBack(text: string, activeIndex: number = 1): string {
  return parseClozeSegments(text, activeIndex, true)
    .map((seg) => seg.text)
    .join('');
}

/**
 * Strips cloze syntax to plain readable text (used in Card Browser rows and search).
 */
export function stripClozeSyntax(text: string): string {
  return text.replace(CLOZE_REGEX, '$2');
}

export function normalizeTags(tags: readonly string[] | string): string[] {
  const rawList: readonly string[] = typeof tags === 'string' ? tags.split(/[\s,]+/u) : tags;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of rawList) {
    const t = tag
      .trim()
      .toLowerCase()
      .replace(/^#+/u, '')
      .replace(/[^a-z0-9_:/-]/gu, '-');
    if (t && !seen.has(t)) {
      seen.add(t);
      cleaned.push(t);
    }
  }
  return cleaned;
}

/**
 * Expands a Note draft into one or more Flashcards:
 * - basic -> 1 card
 * - reversed -> 2 cards (forward + reverse)
 * - cloze -> 1 card per distinct `{{cN::...}}` index (defaults to c1 if none present)
 */
export function createCardsFromNoteDraft(
  draft: NoteDraftInput,
  now: Date = new Date(),
): Flashcard[] {
  const timestamp = now.toISOString();
  const baseRand = Math.random().toString(36).slice(2, 8);
  const noteId = `note_${now.getTime()}_${baseRand}`;
  const tags = normalizeTags(draft.tags);
  const front = draft.front.trim();
  const back = draft.back.trim();
  const mnemonic = draft.mnemonic?.trim() || undefined;

  if (draft.type === 'cloze') {
    const indices = extractClozeIndices(front);
    const activeIndices = indices.length > 0 ? indices : [1];
    return activeIndices.map((clozeIndex, i) => ({
      id: `card_${now.getTime()}_${baseRand}_c${clozeIndex}_${i}`,
      noteId,
      deckId: draft.deckId,
      type: 'cloze',
      front,
      back,
      clozeIndex,
      tags,
      mnemonic,
      suspended: false,
      fsrs: createInitialFsrsState(now),
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
  }

  if (draft.type === 'reversed') {
    return [
      {
        id: `card_${now.getTime()}_${baseRand}_fwd`,
        noteId,
        deckId: draft.deckId,
        type: 'reversed',
        direction: 'forward',
        front,
        back,
        tags,
        mnemonic,
        suspended: false,
        fsrs: createInitialFsrsState(now),
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: `card_${now.getTime()}_${baseRand}_rev`,
        noteId,
        deckId: draft.deckId,
        type: 'reversed',
        direction: 'reverse',
        front: back,
        back: front,
        tags,
        mnemonic,
        suspended: false,
        fsrs: createInitialFsrsState(now),
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ];
  }

  return [
    {
      id: `card_${now.getTime()}_${baseRand}`,
      noteId,
      deckId: draft.deckId,
      type: 'basic',
      front,
      back,
      tags,
      mnemonic,
      suspended: false,
      fsrs: createInitialFsrsState(now),
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ];
}
