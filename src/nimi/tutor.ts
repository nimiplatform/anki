import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
  NimiLocalAppTextTurnInput,
} from '@nimiplatform/sdk/app';
import { extractClozeIndices, normalizeTags } from '@/core/cloze';
import { normalizeDeckName } from '@/core/deckTree';
import type { Flashcard } from '@/core/types';
import {
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type RequireRuntimeFn,
} from './runtime';

export const FLASHCARD_TUTOR_SLOT_ID = 'flashcard_tutor';
export const TUTOR_MAX_TOKENS = 2400;

export const SAMPLE_TUTOR_NOTES = `Topic: Raft Consensus & Leader Leases
- Raft decomposes consensus into Leader Election, Log Replication, and Safety.
- Every server is in one of three states: Follower, Candidate, or Leader.
- Terms act as logical clocks; if a server sees a higher term in any RPC, it immediately reverts to Follower.
- Split votes are prevented using randomized election timeouts (typically 150-300 ms).
- Log Matching Property: if two logs contain an entry with the same index and term, then the logs are identical in all entries up through that index.
- ReadIndex optimization lets a leader serve linearizable reads without writing a no-op log entry, by confirming leadership via a heartbeat quorum round.`;

export interface GeneratedFlashcardItem {
  readonly type: 'basic' | 'cloze';
  readonly front: string;
  readonly back: string;
  readonly tags: readonly string[];
  readonly mnemonic: string;
}

export interface GeneratedFlashcardBatch {
  readonly deckName: string;
  readonly cards: readonly GeneratedFlashcardItem[];
}

export interface MnemonicTutorAdvice {
  readonly explanation: string;
  readonly mnemonic: string;
  readonly memoryHook: string;
  readonly followUpCloze?: GeneratedFlashcardItem;
}

export type TutorStreamOutcome<T> =
  | { readonly status: 'completed'; readonly data: T; readonly rawText: string }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly partialText: string };

type RawTurnResult =
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly partialText: string };

/**
 * Extracts a JSON payload from fenced ```json ... ``` blocks or balanced JSON braces/brackets.
 */
export function extractJsonFromText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Prefer fenced ```json or ``` code blocks
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/giu;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const candidate = match[1]?.trim();
    if (candidate && (candidate.startsWith('{') || candidate.startsWith('['))) {
      return candidate;
    }
  }

  // 2. Fallback: find first balanced top-level JSON object or array
  const firstBrace = trimmed.indexOf('{');
  const firstBracket = trimmed.indexOf('[');
  const start =
    firstBrace >= 0 && (firstBracket < 0 || firstBrace < firstBracket)
      ? firstBrace
      : firstBracket;
  if (start < 0) return null;

  const openChar = trimmed[start];
  const closeChar = openChar === '[' ? ']' : '}';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return trimmed.slice(start, i + 1).trim();
      }
    }
  }

  const lastClose = trimmed.lastIndexOf(closeChar);
  if (lastClose > start) {
    return trimmed.slice(start, lastClose + 1).trim();
  }
  return null;
}

function tryParseJsonLenient(jsonText: string): unknown {
  try {
    return JSON.parse(jsonText);
  } catch {
    // Strip trailing commas before } or ] as a common LLM formatting slip
    const cleaned = jsonText.replace(/,\s*([}\]])/gu, '$1');
    return JSON.parse(cleaned);
  }
}

/**
 * Parses AI-generated flashcards into `{ deckName, cards: [{ type, front, back, tags, mnemonic }] }`.
 */
export function parseGeneratedCards(
  rawText: string,
  fallbackDeckName: string = 'AI Generated Deck',
):
  | { readonly ok: true; readonly batch: GeneratedFlashcardBatch }
  | { readonly ok: false; readonly error: string } {
  const jsonText = extractJsonFromText(rawText);
  if (!jsonText) {
    return {
      ok: false,
      error:
        'Could not locate a JSON flashcard block in the AI response. Please try generating again.',
    };
  }

  let parsed: unknown;
  try {
    parsed = tryParseJsonLenient(jsonText);
  } catch {
    return {
      ok: false,
      error:
        'The AI response contained malformed JSON. Please retry to generate clean flashcards.',
    };
  }

  const obj = Array.isArray(parsed)
    ? { deckName: fallbackDeckName, cards: parsed }
    : parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;

  if (!obj) {
    return {
      ok: false,
      error: 'Unexpected JSON structure: expected an object with a cards array.',
    };
  }

  const rawDeckName =
    typeof obj.deckName === 'string' && obj.deckName.trim()
      ? normalizeDeckName(obj.deckName)
      : normalizeDeckName(fallbackDeckName) || 'AI Generated Deck';

  const rawCards = Array.isArray(obj.cards) ? obj.cards : [];
  const cards: GeneratedFlashcardItem[] = [];

  for (const item of rawCards) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const c = item as Record<string, unknown>;
    const front = typeof c.front === 'string' ? c.front.trim() : '';
    const back = typeof c.back === 'string' ? c.back.trim() : '';
    if (!front) continue;

    const rawType = typeof c.type === 'string' ? c.type.trim().toLowerCase() : '';
    const hasCloze = extractClozeIndices(front).length > 0;
    const type: 'basic' | 'cloze' =
      rawType === 'cloze' || (rawType !== 'basic' && hasCloze) ? 'cloze' : 'basic';

    // Ensure basic cards always have a non-empty back
    if (type === 'basic' && !back) continue;

    const tags = Array.isArray(c.tags)
      ? normalizeTags(c.tags.filter((t): t is string => typeof t === 'string'))
      : typeof c.tags === 'string'
        ? normalizeTags(c.tags)
        : [];

    const mnemonic =
      typeof c.mnemonic === 'string' ? c.mnemonic.trim() : '';

    cards.push({
      type,
      front,
      back,
      tags,
      mnemonic,
    });
  }

  if (cards.length === 0) {
    return {
      ok: false,
      error:
        'No valid flashcards were found in the JSON output. Ensure each card has a front and back (or cloze deletion).',
    };
  }

  return {
    ok: true,
    batch: {
      deckName: rawDeckName,
      cards,
    },
  };
}

/**
 * Parses the AI Explain & Mnemonic Tutor response for a hard/leech card.
 */
export function parseMnemonicResponse(
  rawText: string,
):
  | { readonly ok: true; readonly advice: MnemonicTutorAdvice }
  | { readonly ok: false; readonly error: string } {
  const jsonText = extractJsonFromText(rawText);
  if (!jsonText) {
    const clean = rawText.trim();
    if (!clean) {
      return { ok: false, error: 'AI returned an empty mnemonic response.' };
    }
    return {
      ok: true,
      advice: {
        explanation: clean,
        mnemonic: '',
        memoryHook: '',
      },
    };
  }

  try {
    const parsed = tryParseJsonLenient(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Expected a JSON object for the mnemonic explanation.' };
    }
    const obj = parsed as Record<string, unknown>;
    const explanation =
      typeof obj.explanation === 'string' ? obj.explanation.trim() : '';
    const mnemonic = typeof obj.mnemonic === 'string' ? obj.mnemonic.trim() : '';
    const memoryHook =
      typeof obj.memoryHook === 'string' ? obj.memoryHook.trim() : '';

    if (!explanation && !mnemonic) {
      return { ok: false, error: 'Mnemonic response was missing explanation and mnemonic fields.' };
    }

    let followUpCloze: GeneratedFlashcardItem | undefined;
    if (obj.followUpCloze && typeof obj.followUpCloze === 'object' && !Array.isArray(obj.followUpCloze)) {
      const f = obj.followUpCloze as Record<string, unknown>;
      const front = typeof f.front === 'string' ? f.front.trim() : '';
      const back = typeof f.back === 'string' ? f.back.trim() : '';
      if (front) {
        followUpCloze = {
          type: extractClozeIndices(front).length > 0 ? 'cloze' : 'basic',
          front,
          back,
          tags: Array.isArray(f.tags)
            ? normalizeTags(f.tags.filter((t): t is string => typeof t === 'string'))
            : ['ai-reinforcement'],
          mnemonic: mnemonic,
        };
      }
    }

    return {
      ok: true,
      advice: {
        explanation: explanation || mnemonic,
        mnemonic: mnemonic || memoryHook,
        memoryHook,
        followUpCloze,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Could not parse the AI mnemonic JSON payload. Please try again.',
    };
  }
}

export function buildGenerateCardsMessages(
  notes: string,
  targetDeckName: string,
  cardCount: number = 5,
): readonly NimiLocalAppTextMessage[] {
  const clampedCount = Math.max(2, Math.min(12, Math.round(cardCount)));
  const example = {
    deckName: targetDeckName || 'Systems::Distributed Consensus',
    cards: [
      {
        type: 'cloze',
        front: 'In Raft, split votes are avoided by using {{c1::randomized election timeouts::150-300 ms}}.',
        back: 'Randomized timeouts prevent followers from becoming candidates simultaneously.',
        tags: ['raft', 'leader-election'],
        mnemonic: 'Random alarm clocks stop everyone from shouting "vote for me!" at the exact same tick.',
      },
      {
        type: 'basic',
        front: 'What does a Raft server do immediately upon receiving an RPC with a higher term?',
        back: 'It updates its currentTerm to the higher term and immediately transitions to Follower state.',
        tags: ['raft', 'terms'],
        mnemonic: 'Higher term = instant crown surrender back to Follower.',
      },
    ],
  };

  return [
    {
      role: 'system',
      text: [
        'You are Anki AI Flashcard Tutor, an expert in cognitive science, SuperMemo 20 Rules of Formulating Knowledge, and FSRS spaced repetition.',
        `Convert the user's study notes or topic into ${clampedCount} atomic, high-retention flashcards mixing "basic" and "cloze" cards.`,
        'Rules:',
        '- Each card must test ONE atomic fact or relationship.',
        '- For "cloze" cards, use authentic Anki cloze syntax `{{c1::answer::optional hint}}` in `front`, and put concise supporting context in `back`.',
        '- Include 1-3 short kebab-case `tags` and a vivid, concise `mnemonic` per card.',
        '- Output ONLY a single fenced ```json code block matching this exact schema:',
        JSON.stringify(example),
      ].join('\n'),
    },
    {
      role: 'user',
      text: `Target deck: ${targetDeckName || 'Suggest an appropriate hierarchical Deck::Subdeck name'}\n\nStudy notes or topic:\n${notes.trim()}`,
    },
  ];
}

export function buildExplainMnemonicMessages(
  card: Flashcard,
  deckName: string,
): readonly NimiLocalAppTextMessage[] {
  const example = {
    explanation: 'Clear 2-3 sentence intuitive explanation breaking down why the fact works.',
    mnemonic: 'Short vivid memorable mnemonic or acronym to recall the answer under pressure.',
    memoryHook: 'Concrete analogy or visual contrast separating this from common confusions.',
    followUpCloze: {
      type: 'cloze',
      front: 'Reinforcement sentence with {{c1::key term::short hint}}.',
      back: 'Brief context reinforcing the distinction.',
      tags: ['leech-rescue'],
    },
  };

  return [
    {
      role: 'system',
      text: [
        'You are Anki AI Leech & Mnemonic Tutor.',
        'Help a learner conquer a difficult spaced-repetition card by giving a crystal-clear intuition, a sticky mnemonic, a contrast hook, and an optional reinforcing Cloze card.',
        'Output ONLY a single fenced ```json code block matching this exact schema:',
        JSON.stringify(example),
      ].join('\n'),
    },
    {
      role: 'user',
      text: JSON.stringify(
        {
          deck: deckName,
          cardType: card.type,
          front: card.front,
          back: card.back,
          existingMnemonic: card.mnemonic ?? '',
          tags: card.tags,
          fsrsStats: {
            difficulty: card.fsrs.difficulty,
            stabilityDays: card.fsrs.stability,
            lapses: card.fsrs.lapses,
            reps: card.fsrs.reps,
          },
        },
        null,
        2,
      ),
    },
  ];
}

async function runTutorTextTurn(options: {
  readonly messages: readonly NimiLocalAppTextMessage[];
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<RawTurnResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: 'AI Flashcard Tutor',
    slotId: FLASHCARD_TUTOR_SLOT_ID,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required', blocked: runtime };
  }

  const { scope } = runtime;
  if (scope.signal.aborted || options.signal?.aborted) {
    return { status: 'cancelled', partialText: '' };
  }

  let cancelled = false;
  let cancelStreamFn: (() => Promise<void>) | null = null;
  const triggerCancel = () => {
    if (cancelled) return;
    cancelled = true;
    void cancelStreamFn?.().catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(triggerCancel);
  options.signal?.addEventListener('abort', triggerCancel, { once: true });
  scope.signal.addEventListener('abort', triggerCancel, { once: true });

  let accumulated = '';
  try {
    const turnInput: NimiLocalAppTextTurnInput = {
      selection: { slotId: FLASHCARD_TUTOR_SLOT_ID },
      messages: [...options.messages],
      maxTokens: options.maxTokens ?? TUTOR_MAX_TOKENS,
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    };

    const stream = await scope.client.ai.text.streamTurn(turnInput);
    cancelStreamFn = () => stream.cancel();

    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      await stream.cancel().catch(() => undefined);
      return { status: 'cancelled', partialText: accumulated };
    }

    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (cancelled || scope.signal.aborted || options.signal?.aborted) {
        await stream.cancel().catch(() => undefined);
        return { status: 'cancelled', partialText: accumulated };
      }

      if (event.type === 'delta' && event.text) {
        accumulated += event.text;
        options.onDelta?.(event.text, accumulated);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI generation failed'}${hint}`,
          partialText: accumulated,
        };
      } else if (event.type === 'completed') {
        return { status: 'completed', text: accumulated };
      }
    }

    return cancelled
      ? { status: 'cancelled', partialText: accumulated }
      : { status: 'completed', text: accumulated };
  } catch (error) {
    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      return { status: 'cancelled', partialText: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      partialText: accumulated,
    };
  } finally {
    unregister();
    options.signal?.removeEventListener('abort', triggerCancel);
    scope.signal.removeEventListener('abort', triggerCancel);
  }
}

export async function generateFlashcardsWithAi(options: {
  readonly notes: string;
  readonly targetDeckName: string;
  readonly cardCount?: number;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<TutorStreamOutcome<GeneratedFlashcardBatch>> {
  const turn = await runTutorTextTurn({
    messages: buildGenerateCardsMessages(
      options.notes,
      options.targetDeckName,
      options.cardCount ?? 5,
    ),
    maxTokens: TUTOR_MAX_TOKENS,
    temperature: 0.35,
    signal: options.signal,
    onDelta: options.onDelta,
    requireRuntimeFn: options.requireRuntimeFn,
  });

  if (turn.status !== 'completed') {
    return turn;
  }

  const parsed = parseGeneratedCards(turn.text, options.targetDeckName);
  if (!parsed.ok) {
    return {
      status: 'failed',
      message: parsed.error,
      partialText: turn.text,
    };
  }

  return {
    status: 'completed',
    data: parsed.batch,
    rawText: turn.text,
  };
}

export async function explainCardMnemonicWithAi(options: {
  readonly card: Flashcard;
  readonly deckName: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<TutorStreamOutcome<MnemonicTutorAdvice>> {
  const turn = await runTutorTextTurn({
    messages: buildExplainMnemonicMessages(options.card, options.deckName),
    maxTokens: TUTOR_MAX_TOKENS,
    temperature: 0.45,
    signal: options.signal,
    onDelta: options.onDelta,
    requireRuntimeFn: options.requireRuntimeFn,
  });

  if (turn.status !== 'completed') {
    return turn;
  }

  const parsed = parseMnemonicResponse(turn.text);
  if (!parsed.ok) {
    return {
      status: 'failed',
      message: parsed.error,
      partialText: turn.text,
    };
  }

  return {
    status: 'completed',
    data: parsed.advice,
    rawText: turn.text,
  };
}
