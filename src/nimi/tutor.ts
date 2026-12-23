import {
  getAccountEpoch,
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
} from './runtime';

export const FLASHCARD_TUTOR_SLOT_ID = 'flashcard_tutor';

export interface GeneratedFlashcardDraft {
  readonly notetypeName: 'Basic' | 'Cloze';
  readonly front: string;
  readonly back: string;
  readonly tags: readonly string[];
}

export type TutorResult =
  | { readonly status: 'ok'; readonly cards: readonly GeneratedFlashcardDraft[]; readonly explanation?: string }
  | { readonly status: 'connection-required'; readonly reason: string; readonly prompted: boolean }
  | { readonly status: 'stale' }
  | { readonly status: 'aborted' }
  | { readonly status: 'error'; readonly message: string };

export function parseGeneratedCards(raw: string): readonly GeneratedFlashcardDraft[] {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model did not return a JSON flashcard payload.');
  }
  const parsed = JSON.parse(candidate.slice(start, end + 1)) as { cards?: unknown };
  if (!Array.isArray(parsed.cards) || parsed.cards.length === 0) {
    throw new Error('JSON response contained no cards.');
  }
  const out: GeneratedFlashcardDraft[] = [];
  for (const item of parsed.cards.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const front = typeof obj.front === 'string' ? obj.front.trim() : '';
    const back = typeof obj.back === 'string' ? obj.back.trim() : '';
    if (!front) continue;
    const isCloze = obj.notetypeName === 'Cloze' || /\{\{c\d+::/u.test(front);
    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
      : ['ai-draft'];
    out.push({
      notetypeName: isCloze ? 'Cloze' : 'Basic',
      front,
      back,
      tags,
    });
  }
  if (out.length === 0) {
    throw new Error('No valid flashcards could be extracted from model output.');
  }
  return out;
}

export async function runFlashcardTutor(
  mode: 'generate' | 'explain',
  inputText: string,
): Promise<TutorResult> {
  const trimmed = inputText.trim();
  if (!trimmed) {
    return { status: 'error', message: 'Enter study notes or a card prompt first.' };
  }

  const capturedEpoch = getAccountEpoch();
  const runtimeResult = await guardNimiRuntime({
    feature: 'AI Flashcard & Mnemonic Tutor',
    action: 'ai',
    slotId: FLASHCARD_TUTOR_SLOT_ID,
  });

  if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return {
      status: 'connection-required',
      reason: runtimeResult.reason,
      prompted: runtimeResult.prompted,
    };
  }

  const { scope } = runtimeResult;
  if (scope.signal.aborted) return { status: 'aborted' };

  let aborted = false;
  let cancelCalled = false;
  let activeCancel: (() => Promise<void>) | null = null;
  const cancelOnce = () => {
    if (cancelCalled || !activeCancel) return Promise.resolve();
    cancelCalled = true;
    return activeCancel().catch(() => {});
  };
  const triggerAbort = () => {
    aborted = true;
    void cancelOnce();
  };

  scope.signal.addEventListener('abort', triggerAbort, { once: true });
  const unregister = registerActiveNimiOperation(triggerAbort);

  try {
    const systemPrompt =
      mode === 'generate'
        ? [
            'You are an expert Anki spaced-repetition tutor.',
            'Convert the user notes into 3-5 atomic, unambiguous Anki flashcards.',
            'Return ONLY valid JSON: {"cards":[{"notetypeName":"Basic"|"Cloze","front":"...","back":"...","tags":["topic"]}]}',
            'For Cloze cards use Anki syntax {{c1::answer}} in front and optional extra context in back.',
          ].join(' ')
        : 'You are an expert spaced-repetition memory coach. Give a concise explanation and one memorable mnemonic for this Anki card.';

    const subscription = await scope.client.ai.text.streamTurn({
      selection: { slotId: FLASHCARD_TUTOR_SLOT_ID },
      messages: [
        { role: 'system', text: systemPrompt },
        { role: 'user', text: trimmed },
      ],
      temperature: 0.4,
      maxTokens: 1200,
    });
    activeCancel = subscription.cancel;

    if (aborted || scope.signal.aborted || getAccountEpoch() !== capturedEpoch) {
      await cancelOnce();
      return getAccountEpoch() !== capturedEpoch ? { status: 'stale' } : { status: 'aborted' };
    }

    let text = '';
    for await (const event of subscription) {
      if (getAccountEpoch() !== capturedEpoch) {
        await cancelOnce();
        return { status: 'stale' };
      }
      if (aborted || scope.signal.aborted) {
        await cancelOnce();
        return { status: 'aborted' };
      }
      if (event.type === 'delta') text += event.text;
      else if (event.type === 'failed') {
        return { status: 'error', message: event.actionHint || event.reasonCode || 'AI Tutor failed.' };
      }
    }

    if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
    if (aborted || scope.signal.aborted) return { status: 'aborted' };

    if (mode === 'explain') {
      return { status: 'ok', cards: [], explanation: text.trim() };
    }
    return { status: 'ok', cards: parseGeneratedCards(text) };
  } catch (error) {
    if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
    if (aborted || scope.signal.aborted) return { status: 'aborted' };
    return { status: 'error', message: error instanceof Error ? error.message : 'AI Tutor failed.' };
  } finally {
    scope.signal.removeEventListener('abort', triggerAbort);
    unregister();
  }
}
