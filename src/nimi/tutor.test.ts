import { describe, expect, it, vi } from 'vitest';
import {
  explainCardMnemonicWithAi,
  FLASHCARD_TUTOR_SLOT_ID,
  generateFlashcardsWithAi,
  parseGeneratedCards,
  parseMnemonicResponse,
  TUTOR_MAX_TOKENS,
} from './tutor';
import { createSeedWorkspace } from '@/core/seedData';

describe('AI Flashcard & Mnemonic Tutor (src/nimi/tutor.ts)', () => {
  it('extracts fenced JSON flashcard batches with Basic & Cloze cards, tags, and mnemonics', () => {
    const raw = `Here are your atomic flashcards:
\`\`\`json
{
  "deckName": "Systems::Raft Mastery",
  "cards": [
    {
      "type": "cloze",
      "front": "In Raft, split votes are avoided with {{c1::randomized election timeouts::150-300ms}}.",
      "back": "Prevents simultaneous candidate elections.",
      "tags": ["Raft", "Leader Election"],
      "mnemonic": "Staggered alarm clocks stop everyone waking up together."
    },
    {
      "type": "basic",
      "front": "What happens when a Raft leader receives an RPC with a higher term?",
      "back": "It immediately updates its term and reverts to Follower.",
      "tags": ["raft", "terms"],
      "mnemonic": "Higher term takes the crown.",
    }
  ]
}
\`\`\``;

    const parsed = parseGeneratedCards(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.batch.deckName).toBe('Systems::Raft Mastery');
      expect(parsed.batch.cards).toHaveLength(2);
      expect(parsed.batch.cards[0].type).toBe('cloze');
      expect(parsed.batch.cards[0].tags).toEqual(['raft', 'leader-election']);
      expect(parsed.batch.cards[1].type).toBe('basic');
      expect(parsed.batch.cards[1].mnemonic).toContain('crown');
    }
  });

  it('fails gracefully when AI response contains no valid JSON flashcard block', () => {
    const bad = parseGeneratedCards('Sorry, I wrote prose with no JSON structure.');
    expect(bad.ok).toBe(false);
  });

  it('calls requireNimiRuntime with flashcard_tutor slot and streams with maxTokens: 2400', async () => {
    const streamTurnMock = vi.fn().mockResolvedValue({
      cancel: vi.fn().mockResolvedValue(undefined),
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'delta',
          text: '```json\n{"deckName":"Systems::Raft","cards":[{"type":"basic","front":"Q1","back":"A1","tags":["raft"],"mnemonic":"M1"}]}\n```',
        };
        yield { type: 'completed' };
      },
    });

    const controller = new AbortController();
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: controller.signal,
        client: { ai: { text: { streamTurn: streamTurnMock } } },
      },
    });

    const result = await generateFlashcardsWithAi({
      notes: 'Raft uses randomized timeouts',
      targetDeckName: 'Systems::Distributed Consensus',
      requireRuntimeFn,
    });

    expect(requireRuntimeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: 'AI Flashcard Tutor',
        slotId: FLASHCARD_TUTOR_SLOT_ID,
      }),
    );
    expect(streamTurnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: FLASHCARD_TUTOR_SLOT_ID },
        maxTokens: TUTOR_MAX_TOKENS,
      }),
    );
    expect(TUTOR_MAX_TOKENS).toBe(2400);
    expect(result.status).toBe('completed');
    if (result.status === 'completed') {
      expect(result.data.cards).toHaveLength(1);
    }
  });

  it('cancels silently with connection-required when runtime is not connected', async () => {
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
    });

    const result = await generateFlashcardsWithAi({
      notes: 'Some study notes',
      targetDeckName: 'Languages::Japanese N3',
      requireRuntimeFn,
    });
    expect(result.status).toBe('connection-required');
  });

  it('parses Explain & Mnemonic tutor advice including optional follow-up cloze card', async () => {
    const seed = createSeedWorkspace();
    const hardCard = seed.cards[1];
    const parsed = parseMnemonicResponse(`\`\`\`json
{
  "explanation": "Double negation turns impossibility into necessity.",
  "mnemonic": "Two negatives lock the door behind you so you MUST walk forward.",
  "memoryHook": "Contrast わけにはいかない (forbidden) vs ないわけにはいかない (compelled).",
  "followUpCloze": {
    "type": "cloze",
    "front": "Double-negative obligation uses {{c1::ないわけにはいかない::must do}}.",
    "back": "Literally: cannot afford not to.",
    "tags": ["jlpt-n3", "leech-rescue"]
  }
}
\`\`\``);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.advice.mnemonic).toContain('Two negatives');
      expect(parsed.advice.followUpCloze?.type).toBe('cloze');
    }

    const controller = new AbortController();
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: controller.signal,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield {
                    type: 'delta',
                    text: '{"explanation":"Clear breakdown.","mnemonic":"Sticky hook.","memoryHook":"Analogy."}',
                  };
                  yield { type: 'completed' };
                },
              }),
            },
          },
        },
      },
    });

    const outcome = await explainCardMnemonicWithAi({
      card: hardCard,
      deckName: 'Languages::Japanese N3',
      requireRuntimeFn,
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.data.mnemonic).toBe('Sticky hook.');
    }
  });
});
