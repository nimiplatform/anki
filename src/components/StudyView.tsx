import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  Lightbulb,
  PauseCircle,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { computeDeckCounts, getDeckIdsUnderPath } from '@/core/deckTree';
import {
  getCardCurrentRetrievability,
  isCardDue,
  isLeechCard,
  previewSchedule,
} from '@/core/fsrs';
import type { Deck, Flashcard, FsrsConfig, FsrsRating } from '@/core/types';
import { ClozeRenderer } from './ClozeRenderer';

export interface StudyViewProps {
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly activeDeckTarget: string | null;
  readonly fsrsConfig: FsrsConfig;
  readonly onSelectDeckTarget: (deckId: string | null) => void;
  readonly onGradeCard: (
    cardId: string,
    rating: FsrsRating,
    reviewDurationMs: number,
  ) => void;
  readonly onToggleSuspend: (cardId: string) => void;
  readonly onEditCardInBrowser: (cardId: string) => void;
  readonly onAskAiMnemonic: (card: Flashcard) => void;
  readonly onOpenDecks: () => void;
  readonly keyboardDisabled: boolean;
}

export function StudyView({
  decks,
  cards,
  activeDeckTarget,
  fsrsConfig,
  onSelectDeckTarget,
  onGradeCard,
  onToggleSuspend,
  onEditCardInBrowser,
  onAskAiMnemonic,
  onOpenDecks,
  keyboardDisabled,
}: StudyViewProps) {
  const [revealed, setRevealed] = useState(false);
  const [practiceAhead, setPracticeAhead] = useState(false);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const cardShownAtRef = useRef<number>(Date.now());

  const deckNameById = useMemo(
    () => new Map(decks.map((d) => [d.id, d.name])),
    [decks],
  );

  const scopedCards = useMemo(() => {
    if (!activeDeckTarget) return cards;
    const ids = getDeckIdsUnderPath(decks, activeDeckTarget);
    if (ids.size === 0) return cards;
    return cards.filter((c) => ids.has(c.deckId));
  }, [activeDeckTarget, decks, cards]);

  const now = useMemo(() => new Date(), [cards, sessionReviewed, activeDeckTarget, practiceAhead]);
  const counts = useMemo(() => computeDeckCounts(scopedCards, now), [scopedCards, now]);

  const queue = useMemo(() => {
    const active = scopedCards.filter((c) => !c.suspended);
    const due = active.filter((c) => isCardDue(c, now));
    const pool = due.length > 0 ? due : practiceAhead ? active : [];

    // Order: learning/relearning due first, then review due, then new cards
    const priority = (card: Flashcard): number => {
      if (card.fsrs.state === 'learning' || card.fsrs.state === 'relearning') return 0;
      if (card.fsrs.state === 'review') return 1;
      return 2;
    };

    return [...pool].sort((a, b) => {
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      return a.fsrs.dueAt.localeCompare(b.fsrs.dueAt);
    });
  }, [scopedCards, now, practiceAhead]);

  const currentCard = queue[0] ?? null;

  useEffect(() => {
    setRevealed(false);
    cardShownAtRef.current = Date.now();
  }, [currentCard?.id]);

  const schedulePreview = useMemo(() => {
    if (!currentCard) return null;
    return previewSchedule(currentCard, new Date(), fsrsConfig);
  }, [currentCard, fsrsConfig, revealed]);

  const handleGrade = (rating: FsrsRating) => {
    if (!currentCard || !revealed) return;
    const elapsedMs = Math.max(400, Date.now() - cardShownAtRef.current);
    onGradeCard(currentCard.id, rating, elapsedMs);
    setSessionReviewed((n) => n + 1);
    setRevealed(false);
  };

  // Authentic keyboard-first Anki review: Space reveals, 1/2/3/4 grades
  useEffect(() => {
    if (keyboardDisabled || !currentCard) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((event.code === 'Space' || event.key === 'Enter') && !revealed) {
        event.preventDefault();
        setRevealed(true);
        return;
      }

      if (revealed) {
        if (event.key === '1') {
          event.preventDefault();
          handleGrade(1);
        } else if (event.key === '2') {
          event.preventDefault();
          handleGrade(2);
        } else if (event.key === '3') {
          event.preventDefault();
          handleGrade(3);
        } else if (event.key === '4') {
          event.preventDefault();
          handleGrade(4);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeScopeLabel = useMemo(() => {
    if (!activeDeckTarget) return 'All Decks';
    return deckNameById.get(activeDeckTarget) ?? activeDeckTarget;
  }, [activeDeckTarget, deckNameById]);

  const ratingButtons: readonly {
    readonly rating: FsrsRating;
    readonly colorClasses: string;
  }[] = [
    {
      rating: 1,
      colorClasses:
        'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70',
    },
    {
      rating: 2,
      colorClasses:
        'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70',
    },
    {
      rating: 3,
      colorClasses:
        'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70',
    },
    {
      rating: 4,
      colorClasses:
        'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/70',
    },
  ];

  const currentDeckName = currentCard
    ? deckNameById.get(currentCard.deckId) ?? 'Deck'
    : activeScopeLabel;
  const retrievabilityPct = currentCard
    ? Math.round(getCardCurrentRetrievability(currentCard.fsrs, now) * 100)
    : 100;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Calm Study Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <label htmlFor="study-deck-select" className="sr-only">
            Active study deck
          </label>
          <select
            id="study-deck-select"
            value={activeDeckTarget ?? '__all__'}
            onChange={(e) => {
              setPracticeAhead(false);
              onSelectDeckTarget(e.target.value === '__all__' ? null : e.target.value);
            }}
            className="anki-input px-3 py-1.5 text-sm font-medium"
          >
            <option value="__all__">All Decks ({cards.filter((c) => !c.suspended).length})</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {practiceAhead && (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
              Review Ahead
            </span>
          )}
        </div>

        {/* Authentic Anki Remaining Queue Counters */}
        <div className="flex items-center gap-4 text-xs font-semibold tabular-nums">
          <span className="text-blue-600 dark:text-sky-400" title="New remaining">
            {counts.newCount} New
          </span>
          <span className="text-orange-600 dark:text-amber-400" title="Learning due">
            {counts.learningCount} Learn
          </span>
          <span className="text-emerald-600 dark:text-emerald-400" title="Review due">
            {counts.reviewDueCount} Due
          </span>
          {sessionReviewed > 0 && (
            <span style={{ color: 'var(--anki-text-soft)' }}>
              · {sessionReviewed} done
            </span>
          )}
        </div>
      </div>

      {!currentCard ? (
        <div className="anki-surface flex flex-col items-center rounded-2xl px-6 py-14 text-center">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--anki-accent-soft)' }}
          >
            <CheckCircle2 className="h-7 w-7 text-sky-500" />
          </div>
          <h2 className="mt-4 text-xl font-bold tracking-tight">
            Congratulations! You have finished this deck for now.
          </h2>
          <p className="mt-2 max-w-md text-sm" style={{ color: 'var(--anki-text-muted)' }}>
            FSRS has scheduled every card in <strong>{activeScopeLabel}</strong> for its optimal
            memory interval. Come back when cards are due, switch decks, or review ahead.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenDecks}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500"
            >
              Back to Decks
            </button>
            {scopedCards.some((c) => !c.suspended) && (
              <button
                type="button"
                onClick={() => setPracticeAhead(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-semibold transition hover:border-sky-400"
                style={{ borderColor: 'var(--anki-border-strong)' }}
              >
                <RotateCcw className="h-4 w-4 text-sky-500" />
                <span>Review Ahead</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <article className="anki-surface flex flex-col overflow-hidden rounded-2xl">
          {/* Card Header Metadata */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3 text-xs"
            style={{ borderColor: 'var(--anki-border)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold" style={{ color: 'var(--anki-text-muted)' }}>
                {currentDeckName}
              </span>
              <span
                className="rounded-md px-2 py-0.5 font-medium capitalize"
                style={{
                  backgroundColor: 'var(--anki-accent-soft)',
                  color: 'var(--anki-accent-ink)',
                }}
              >
                {currentCard.type === 'cloze'
                  ? `Cloze c${currentCard.clozeIndex ?? 1}`
                  : currentCard.type === 'reversed'
                    ? `Reversed (${currentCard.direction ?? 'forward'})`
                    : 'Basic'}
              </span>
              {isLeechCard(currentCard) && (
                <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-600 dark:text-rose-300">
                  <AlertTriangle className="h-3 w-3" />
                  Hard / Leech ({currentCard.fsrs.lapses} lapses)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span
                className="hidden rounded-md px-2 py-0.5 font-mono text-[11px] anki-subtle sm:inline-block"
                style={{ color: 'var(--anki-text-soft)' }}
                title="FSRS Memory State: Stability (days), Difficulty (1-10), Retrievability (%)"
              >
                S:{currentCard.fsrs.stability > 0 ? `${currentCard.fsrs.stability.toFixed(1)}d` : 'new'}{' '}
                · D:{currentCard.fsrs.difficulty > 0 ? currentCard.fsrs.difficulty.toFixed(1) : '—'}{' '}
                · R:{retrievabilityPct}%
              </span>

              <button
                type="button"
                onClick={() => onAskAiMnemonic(currentCard)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-sky-600 transition hover:bg-sky-500/10 dark:text-sky-400"
                title="Explain concept & create mnemonic with AI Tutor"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Mnemonic</span>
              </button>

              <button
                type="button"
                onClick={() => onEditCardInBrowser(currentCard.id)}
                className="rounded-md p-1 transition hover:bg-slate-500/10"
                style={{ color: 'var(--anki-text-soft)' }}
                title="Edit card in Browser"
                aria-label="Edit card"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onToggleSuspend(currentCard.id)}
                className="rounded-md p-1 transition hover:bg-slate-500/10"
                style={{ color: 'var(--anki-text-soft)' }}
                title="Suspend card"
                aria-label="Suspend card"
              >
                <PauseCircle className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Card Content Body */}
          <div className="flex min-h-[270px] flex-col justify-center px-6 py-9 sm:px-10">
            <div className="text-center text-lg font-medium sm:text-xl">
              <ClozeRenderer
                text={currentCard.front}
                type={currentCard.type}
                clozeIndex={currentCard.clozeIndex}
                revealed={revealed}
              />
            </div>

            {revealed && (
              <div className="mt-7 space-y-4">
                <div
                  className="border-t pt-6"
                  style={{ borderColor: 'var(--anki-border)' }}
                >
                  {currentCard.back && (
                    <div
                      className="whitespace-pre-wrap text-center text-base leading-relaxed sm:text-lg"
                      style={{ color: 'var(--anki-text)' }}
                    >
                      {currentCard.back}
                    </div>
                  )}
                </div>

                {currentCard.mnemonic && (
                  <div
                    className="mx-auto flex max-w-xl items-start gap-2.5 rounded-xl border px-4 py-3 text-left text-sm"
                    style={{
                      backgroundColor: 'var(--anki-accent-soft)',
                      borderColor: 'color-mix(in srgb, var(--anki-accent) 35%, transparent)',
                    }}
                  >
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-300" />
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                        Mnemonic
                      </div>
                      <p className="mt-0.5 text-sm leading-relaxed">{currentCard.mnemonic}</p>
                    </div>
                  </div>
                )}

                {currentCard.tags.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                    {currentCard.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-medium anki-subtle"
                        style={{ color: 'var(--anki-text-soft)' }}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action Footer: Show Answer OR 4 Authentic FSRS Rating Buttons */}
          <div
            className="border-t px-5 py-4 anki-subtle"
            style={{ borderColor: 'var(--anki-border)' }}
          >
            {!revealed ? (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  data-testid="anki-show-answer-btn"
                  onClick={() => setRevealed(true)}
                  className="inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:brightness-105"
                  style={{
                    background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
                  }}
                >
                  <Eye className="h-4 w-4" />
                  <span>Show Answer</span>
                  <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 font-mono text-[11px]">
                    Space
                  </span>
                </button>
              </div>
            ) : (
              schedulePreview && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {ratingButtons.map(({ rating, colorClasses }) => {
                    const option = schedulePreview[rating];
                    return (
                      <button
                        key={rating}
                        type="button"
                        data-testid={`anki-grade-${option.label.toLowerCase()}`}
                        onClick={() => handleGrade(rating)}
                        className={`flex flex-col items-center rounded-xl border px-3 py-2.5 transition ${colorClasses}`}
                      >
                        <span className="text-[11px] font-semibold opacity-80">
                          {option.intervalLabel}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-sm font-bold">
                          <span className="font-mono text-xs opacity-70">{option.shortcut}</span>
                          <span>{option.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )
            )}
          </div>
        </article>
      )}
    </div>
  );
}
