import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  FileText,
  Lightbulb,
  Loader2,
  Plus,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { isLeechCard } from '@/core/fsrs';
import { stripClozeSyntax } from '@/core/cloze';
import type { Deck, Flashcard } from '@/core/types';
import {
  explainCardMnemonicWithAi,
  FLASHCARD_TUTOR_SLOT_ID,
  generateFlashcardsWithAi,
  SAMPLE_TUTOR_NOTES,
  type GeneratedFlashcardBatch,
  type GeneratedFlashcardItem,
  type MnemonicTutorAdvice,
} from '@/nimi/tutor';

export type AiTutorMode = 'generate' | 'mnemonic';

export interface AiTutorDrawerProps {
  readonly open: boolean;
  readonly initialMode: AiTutorMode;
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly selectedDeckId: string | null;
  readonly targetCardForMnemonic: Flashcard | null;
  readonly onClose: () => void;
  readonly onAddGeneratedCards: (
    targetDeckIdOrName: { readonly deckId?: string; readonly deckName: string },
    cards: readonly GeneratedFlashcardItem[],
  ) => void;
  readonly onApplyMnemonicToCard: (cardId: string, mnemonic: string) => void;
}

export function AiTutorDrawer({
  open,
  initialMode,
  decks,
  cards,
  selectedDeckId,
  targetCardForMnemonic,
  onClose,
  onAddGeneratedCards,
  onApplyMnemonicToCard,
}: AiTutorDrawerProps) {
  const [mode, setMode] = useState<AiTutorMode>(initialMode);
  const [notesInput, setNotesInput] = useState('');
  const [targetDeckChoice, setTargetDeckChoice] = useState<string>(
    selectedDeckId ?? decks[0]?.id ?? '__ai_suggest__',
  );
  const [cardCount, setCardCount] = useState<number>(5);
  const [selectedCardId, setSelectedCardId] = useState<string>(
    targetCardForMnemonic?.id ?? cards[0]?.id ?? '',
  );

  const [streaming, setStreaming] = useState(false);
  const [streamPreview, setStreamPreview] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedBatch, setGeneratedBatch] = useState<GeneratedFlashcardBatch | null>(null);
  const [selectedDraftIndices, setSelectedDraftIndices] = useState<Set<number>>(new Set());
  const [mnemonicAdvice, setMnemonicAdvice] = useState<MnemonicTutorAdvice | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, open]);

  useEffect(() => {
    if (selectedDeckId && decks.some((d) => d.id === selectedDeckId)) {
      setTargetDeckChoice(selectedDeckId);
    }
  }, [selectedDeckId, decks]);

  useEffect(() => {
    if (targetCardForMnemonic) {
      setSelectedCardId(targetCardForMnemonic.id);
    } else if (!selectedCardId && cards.length > 0) {
      const hardCard = cards.find((c) => isLeechCard(c)) ?? cards[0];
      setSelectedCardId(hardCard.id);
    }
  }, [targetCardForMnemonic, cards, selectedCardId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const deckNameById = useMemo(
    () => new Map(decks.map((d) => [d.id, d.name])),
    [decks],
  );

  const selectedCardForMnemonic = useMemo(
    () => cards.find((c) => c.id === selectedCardId) ?? cards[0] ?? null,
    [cards, selectedCardId],
  );

  if (!open) return null;

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const handleLoadSample = () => {
    setNotesInput(SAMPLE_TUTOR_NOTES);
    setErrorMsg(null);
    setSavedNotice(null);
  };

  const handleGenerateCards = async () => {
    const trimmed = notesInput.trim();
    if (!trimmed) {
      setErrorMsg('Paste study notes or a topic first, or load the sample notes.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setStreamPreview('');
    setErrorMsg(null);
    setGeneratedBatch(null);
    setSavedNotice(null);

    const chosenDeck = decks.find((d) => d.id === targetDeckChoice);
    const targetDeckName = chosenDeck ? chosenDeck.name : '';

    const result = await generateFlashcardsWithAi({
      notes: trimmed,
      targetDeckName,
      cardCount,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => {
        setStreamPreview(accumulated);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required' || result.status === 'cancelled') {
      return;
    }

    if (result.status === 'failed') {
      setErrorMsg(result.message);
      return;
    }

    setGeneratedBatch(result.data);
    setSelectedDraftIndices(new Set(result.data.cards.map((_, idx) => idx)));
  };

  const handleAddBatchToDeck = () => {
    if (!generatedBatch) return;
    const chosenCards = generatedBatch.cards.filter((_, idx) =>
      selectedDraftIndices.has(idx),
    );
    if (chosenCards.length === 0) {
      setErrorMsg('Select at least one generated card to add.');
      return;
    }

    const chosenDeck = decks.find((d) => d.id === targetDeckChoice);
    onAddGeneratedCards(
      {
        deckId: chosenDeck?.id,
        deckName: chosenDeck?.name ?? generatedBatch.deckName,
      },
      chosenCards,
    );
    setSavedNotice(
      `Added ${chosenCards.length} flashcards to ${chosenDeck?.name ?? generatedBatch.deckName}.`,
    );
    setGeneratedBatch(null);
    onClose();
  };

  const handleExplainMnemonic = async () => {
    if (!selectedCardForMnemonic) {
      setErrorMsg('Select a card to explain first.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setStreamPreview('');
    setErrorMsg(null);
    setMnemonicAdvice(null);
    setSavedNotice(null);

    const deckName =
      deckNameById.get(selectedCardForMnemonic.deckId) ?? 'Anki Deck';

    const result = await explainCardMnemonicWithAi({
      card: selectedCardForMnemonic,
      deckName,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => {
        setStreamPreview(accumulated);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required' || result.status === 'cancelled') {
      return;
    }

    if (result.status === 'failed') {
      setErrorMsg(result.message);
      return;
    }

    setMnemonicAdvice(result.data);
  };

  const toggleDraftSelection = (idx: number) => {
    setSelectedDraftIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="AI Flashcard & Mnemonic Tutor"
    >
      <aside
        data-testid="anki-ai-drawer"
        className="anki-surface flex h-full w-full max-w-lg flex-col border-l shadow-2xl"
        style={{ borderColor: 'var(--anki-border)' }}
      >
        {/* Drawer Header */}
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-500" />
              <h2 className="text-base font-bold tracking-tight">
                AI Flashcard &amp; Mnemonic Tutor
              </h2>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              On-demand Nimi AI card crafting &amp; leech memory coaching. Review facts before saving.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              handleCancel();
              onClose();
            }}
            aria-label="Close AI Tutor drawer"
            className="rounded-lg p-1.5 transition hover:bg-slate-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Dedicated Model Picker Pill (exclusively mounted inside this on-demand drawer) */}
        <div
          className="flex items-center justify-between gap-2 border-b px-5 py-2.5 anki-subtle"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <span className="text-xs font-medium" style={{ color: 'var(--anki-text-soft)' }}>
            Tutor Model
          </span>
          <nimi-model-pill slot-id={FLASHCARD_TUTOR_SLOT_ID}></nimi-model-pill>
        </div>

        {/* Mode Tabs */}
        <div
          className="grid grid-cols-2 gap-1.5 border-b p-3"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <button
            type="button"
            onClick={() => {
              setMode('generate');
              setErrorMsg(null);
            }}
            className="flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition"
            style={{
              backgroundColor:
                mode === 'generate' ? 'var(--anki-accent-soft)' : 'transparent',
              color:
                mode === 'generate' ? 'var(--anki-accent-ink)' : 'var(--anki-text-muted)',
            }}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Notes → FSRS Cards</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('mnemonic');
              setErrorMsg(null);
            }}
            className="flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition"
            style={{
              backgroundColor:
                mode === 'mnemonic' ? 'var(--anki-accent-soft)' : 'transparent',
              color:
                mode === 'mnemonic' ? 'var(--anki-accent-ink)' : 'var(--anki-text-muted)',
            }}
          >
            <Brain className="h-3.5 w-3.5" />
            <span>Explain &amp; Mnemonic</span>
          </button>
        </div>

        {/* Drawer Scroll Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {mode === 'generate' ? (
            <>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-semibold" htmlFor="ai-target-deck">
                    Target Deck
                  </label>
                  <select
                    id="ai-target-deck"
                    value={targetDeckChoice}
                    onChange={(e) => setTargetDeckChoice(e.target.value)}
                    className="anki-input w-full px-2.5 py-1.5 text-xs"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                    <option value="__ai_suggest__">Let AI suggest a new deck</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold" htmlFor="ai-card-count">
                    Cards
                  </label>
                  <select
                    id="ai-card-count"
                    value={cardCount}
                    onChange={(e) => setCardCount(Number(e.target.value))}
                    className="anki-input w-full px-2.5 py-1.5 text-xs"
                  >
                    {[3, 4, 5, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} cards
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold" htmlFor="anki-ai-input">
                    Study Notes or Topic
                  </label>
                  <button
                    type="button"
                    data-testid="anki-ai-sample-btn"
                    onClick={handleLoadSample}
                    className="text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Load Sample Notes
                  </button>
                </div>
                <textarea
                  id="anki-ai-input"
                  data-testid="anki-ai-input"
                  rows={6}
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="Paste lecture notes, textbook excerpts, or a concept to turn into atomic Basic and {{c1::Cloze}} flashcards..."
                  className="anki-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="anki-ai-generate-btn"
                  disabled={streaming}
                  onClick={() => void handleGenerateCards()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-105 disabled:opacity-60"
                  style={{
                    background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
                  }}
                >
                  {streaming ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Crafting Atomic Cards...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>Generate Atomic FSRS Cards</span>
                    </>
                  )}
                </button>
                {streaming && (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex items-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-semibold"
                    style={{ borderColor: 'var(--anki-border-strong)' }}
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              {streaming && streamPreview && (
                <div
                  className="rounded-xl border p-3 font-mono text-[11px] anki-subtle"
                  style={{ borderColor: 'var(--anki-border)' }}
                >
                  <div className="mb-1 text-[10px] font-semibold uppercase opacity-60">
                    Streaming AI Output
                  </div>
                  <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words">
                    {streamPreview}
                  </pre>
                </div>
              )}

              {generatedBatch && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-bold">
                        Generated {generatedBatch.cards.length} Atomic Cards
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--anki-text-soft)' }}>
                        Deck: {decks.find((d) => d.id === targetDeckChoice)?.name ?? generatedBatch.deckName}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="anki-ai-add-btn"
                      onClick={handleAddBatchToDeck}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add {selectedDraftIndices.size} Cards to Deck</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {generatedBatch.cards.map((card, idx) => {
                      const checked = selectedDraftIndices.has(idx);
                      return (
                        <div
                          key={idx}
                          className="rounded-xl border p-3 text-xs transition"
                          style={{
                            borderColor: checked
                              ? 'var(--anki-accent)'
                              : 'var(--anki-border)',
                            backgroundColor: checked
                              ? 'color-mix(in srgb, var(--anki-accent-soft) 40%, var(--anki-surface))'
                              : 'var(--anki-surface)',
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex cursor-pointer items-center gap-2 font-semibold">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDraftSelection(idx)}
                                className="accent-sky-600"
                              />
                              <span
                                className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                                style={{
                                  backgroundColor: 'var(--anki-accent-soft)',
                                  color: 'var(--anki-accent-ink)',
                                }}
                              >
                                {card.type}
                              </span>
                            </label>
                            {card.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {card.tags.map((t) => (
                                  <span
                                    key={t}
                                    className="rounded px-1.5 py-0.5 text-[10px] anki-subtle"
                                    style={{ color: 'var(--anki-text-soft)' }}
                                  >
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="mt-2 font-medium">{card.front}</div>
                          {card.back && (
                            <div className="mt-1.5 opacity-80">{card.back}</div>
                          )}
                          {card.mnemonic && (
                            <div className="mt-2 flex items-start gap-1.5 text-[11px] text-sky-700 dark:text-sky-300">
                              <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{card.mnemonic}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold" htmlFor="ai-mnemonic-card">
                  Select Card (Hard / Leech Cards Highlighted)
                </label>
                <select
                  id="ai-mnemonic-card"
                  value={selectedCardForMnemonic?.id ?? ''}
                  onChange={(e) => {
                    setSelectedCardId(e.target.value);
                    setMnemonicAdvice(null);
                    setSavedNotice(null);
                  }}
                  className="anki-input w-full px-3 py-2 text-xs"
                >
                  {cards.map((c) => {
                    const prefix = isLeechCard(c) ? '[Hard/Leech] ' : '';
                    const preview = stripClozeSyntax(c.front).slice(0, 68);
                    return (
                      <option key={c.id} value={c.id}>
                        {prefix}
                        {preview}
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedCardForMnemonic && (
                <div
                  className="rounded-xl border p-3.5 text-xs anki-subtle"
                  style={{ borderColor: 'var(--anki-border)' }}
                >
                  <div className="font-semibold">
                    {stripClozeSyntax(selectedCardForMnemonic.front)}
                  </div>
                  {selectedCardForMnemonic.back && (
                    <div className="mt-1.5 opacity-80">{selectedCardForMnemonic.back}</div>
                  )}
                  <div className="mt-2 font-mono text-[11px] opacity-65">
                    Lapses: {selectedCardForMnemonic.fsrs.lapses} · Difficulty:{' '}
                    {selectedCardForMnemonic.fsrs.difficulty > 0
                      ? selectedCardForMnemonic.fsrs.difficulty.toFixed(1)
                      : 'new'}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={streaming || !selectedCardForMnemonic}
                onClick={() => void handleExplainMnemonic()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-105 disabled:opacity-60"
                style={{
                  background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
                }}
              >
                {streaming ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Building Explanation &amp; Mnemonic...</span>
                  </>
                ) : (
                  <>
                    <Brain className="h-4 w-4" />
                    <span>Explain &amp; Create Mnemonic</span>
                  </>
                )}
              </button>

              {mnemonicAdvice && selectedCardForMnemonic && (
                <div className="space-y-3">
                  <div
                    className="rounded-xl border p-3.5 text-xs"
                    style={{ borderColor: 'var(--anki-border)' }}
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                      Intuitive Explanation
                    </div>
                    <p className="mt-1 leading-relaxed">{mnemonicAdvice.explanation}</p>
                  </div>

                  {mnemonicAdvice.mnemonic && (
                    <div
                      className="rounded-xl border p-3.5 text-xs"
                      style={{
                        backgroundColor: 'var(--anki-accent-soft)',
                        borderColor: 'color-mix(in srgb, var(--anki-accent) 40%, transparent)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                          Memory Mnemonic
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onApplyMnemonicToCard(
                              selectedCardForMnemonic.id,
                              mnemonicAdvice.mnemonic,
                            );
                            setSavedNotice('Mnemonic saved to card.');
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                        >
                          <Check className="h-3 w-3" />
                          <span>Save to Card</span>
                        </button>
                      </div>
                      <p className="mt-1.5 text-sm font-medium leading-relaxed">
                        {mnemonicAdvice.mnemonic}
                      </p>
                      {mnemonicAdvice.memoryHook && (
                        <p className="mt-1.5 opacity-80">{mnemonicAdvice.memoryHook}</p>
                      )}
                    </div>
                  )}

                  {mnemonicAdvice.followUpCloze && (
                    <div
                      className="rounded-xl border p-3.5 text-xs"
                      style={{ borderColor: 'var(--anki-border)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">Reinforcement Cloze Card</span>
                        <button
                          type="button"
                          onClick={() => {
                            const followUp = mnemonicAdvice.followUpCloze!;
                            onAddGeneratedCards(
                              {
                                deckId: selectedCardForMnemonic.deckId,
                                deckName:
                                  deckNameById.get(selectedCardForMnemonic.deckId) ?? 'Anki',
                              },
                              [followUp],
                            );
                            setSavedNotice('Added reinforcement card to deck.');
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add Follow-Up</span>
                        </button>
                      </div>
                      <div className="mt-1.5 font-medium">
                        {mnemonicAdvice.followUpCloze.front}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {errorMsg && (
            <div
              data-testid="anki-ai-error"
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {savedNotice && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-300">
              {savedNotice}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
