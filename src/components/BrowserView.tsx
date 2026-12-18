import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { normalizeTags, stripClozeSyntax } from '@/core/cloze';
import { getDisplayCardState, isLeechCard } from '@/core/fsrs';
import type { CardType, Deck, Flashcard } from '@/core/types';

export interface BrowserViewProps {
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly initialSelectedCardId: string | null;
  readonly onUpdateCard: (
    cardId: string,
    patch: {
      readonly deckId: string;
      readonly type: CardType;
      readonly front: string;
      readonly back: string;
      readonly tags: readonly string[];
      readonly mnemonic?: string;
    },
  ) => void;
  readonly onToggleSuspend: (cardId: string) => void;
  readonly onResetCardFsrs: (cardId: string) => void;
  readonly onDeleteCard: (cardId: string) => void;
  readonly onAskAiMnemonic: (card: Flashcard) => void;
}

type StateFilter = 'all' | 'new' | 'learning' | 'review' | 'suspended';

export function BrowserView({
  decks,
  cards,
  initialSelectedCardId,
  onUpdateCard,
  onToggleSuspend,
  onResetCardFsrs,
  onDeleteCard,
  onAskAiMnemonic,
}: BrowserViewProps) {
  const [search, setSearch] = useState('');
  const [deckFilter, setDeckFilter] = useState<string>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(
    initialSelectedCardId ?? cards[0]?.id ?? null,
  );

  useEffect(() => {
    if (initialSelectedCardId) {
      setSelectedCardId(initialSelectedCardId);
    }
  }, [initialSelectedCardId]);

  const deckNameById = useMemo(
    () => new Map(decks.map((d) => [d.id, d.name])),
    [decks],
  );

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const card of cards) {
      for (const tag of card.tags) tagSet.add(tag);
    }
    return [...tagSet].sort();
  }, [cards]);

  const filteredCards = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return cards.filter((card) => {
      if (deckFilter !== 'all' && card.deckId !== deckFilter) return false;

      if (stateFilter === 'suspended') {
        if (!card.suspended) return false;
      } else if (stateFilter === 'new') {
        if (card.suspended || card.fsrs.state !== 'new') return false;
      } else if (stateFilter === 'learning') {
        if (
          card.suspended ||
          (card.fsrs.state !== 'learning' && card.fsrs.state !== 'relearning')
        ) {
          return false;
        }
      } else if (stateFilter === 'review') {
        if (card.suspended || card.fsrs.state !== 'review') return false;
      }

      if (tagFilter !== 'all' && !card.tags.includes(tagFilter)) return false;

      if (needle) {
        const deckName = deckNameById.get(card.deckId) ?? '';
        const hay = `${card.front} ${card.back} ${card.mnemonic ?? ''} ${card.tags.join(' ')} ${deckName}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [cards, deckFilter, stateFilter, tagFilter, search, deckNameById]);

  const selectedCard = useMemo(
    () =>
      filteredCards.find((c) => c.id === selectedCardId) ??
      cards.find((c) => c.id === selectedCardId) ??
      filteredCards[0] ??
      null,
    [filteredCards, cards, selectedCardId],
  );

  // Inspector controlled form state
  const [editDeckId, setEditDeckId] = useState('');
  const [editType, setEditType] = useState<CardType>('basic');
  const [editFront, setEditFront] = useState('');
  const [editBack, setEditBack] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editMnemonic, setEditMnemonic] = useState('');
  const [savedFeedback, setSavedFeedback] = useState(false);
  const frontRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!selectedCard) return;
    setEditDeckId(selectedCard.deckId);
    setEditType(selectedCard.type);
    setEditFront(selectedCard.front);
    setEditBack(selectedCard.back);
    setEditTags(selectedCard.tags.join(' '));
    setEditMnemonic(selectedCard.mnemonic ?? '');
    setSavedFeedback(false);
  }, [selectedCard?.id, selectedCard?.updatedAt]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCard || !editFront.trim()) return;
    onUpdateCard(selectedCard.id, {
      deckId: editDeckId,
      type: editType,
      front: editFront.trim(),
      back: editBack.trim(),
      tags: normalizeTags(editTags),
      mnemonic: editMnemonic.trim() || undefined,
    });
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleWrapCloze = () => {
    const el = frontRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selectedText = editFront.slice(start, end) || 'answer';
    const next = `${editFront.slice(0, start)}{{c1::${selectedText}}}${editFront.slice(end)}`;
    setEditFront(next);
    setEditType('cloze');
  };

  const stateBadges: Record<string, string> = {
    new: 'bg-blue-500/15 text-blue-700 dark:text-sky-300',
    learning: 'bg-orange-500/15 text-orange-700 dark:text-amber-300',
    relearning: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    review: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    suspended: 'bg-slate-500/20 text-slate-600 dark:text-slate-300',
  };

  const statePills: readonly { readonly id: StateFilter; readonly label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'new', label: 'New' },
    { id: 'learning', label: 'Learning' },
    { id: 'review', label: 'Review' },
    { id: 'suspended', label: 'Suspended' },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-6">
      {/* Search & Filter Toolbar */}
      <div className="anki-surface-flat flex flex-wrap items-center gap-3 rounded-xl p-3.5">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--anki-text-soft)' }}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cards, clozes, mnemonics, tags..."
            aria-label="Search flashcards"
            className="anki-input w-full py-1.5 pr-3 pl-9 text-sm"
          />
        </div>

        <select
          aria-label="Filter by deck"
          value={deckFilter}
          onChange={(e) => setDeckFilter(e.target.value)}
          className="anki-input px-2.5 py-1.5 text-xs font-medium"
        >
          <option value="all">All Decks</option>
          {decks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by tag"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="anki-input px-2.5 py-1.5 text-xs font-medium"
        >
          <option value="all">All Tags</option>
          {allTags.map((tag) => (
            <option key={tag} value={tag}>
              #{tag}
            </option>
          ))}
        </select>

        <div className="flex flex-wrap items-center gap-1">
          {statePills.map((pill) => {
            const active = stateFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStateFilter(pill.id)}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                style={{
                  backgroundColor: active ? 'var(--anki-accent-soft)' : 'transparent',
                  color: active ? 'var(--anki-accent-ink)' : 'var(--anki-text-soft)',
                }}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Master-Detail Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Card Table */}
        <section className="anki-surface overflow-hidden rounded-2xl lg:col-span-7">
          <div
            className="flex items-center justify-between border-b px-4 py-2.5 text-xs font-semibold anki-subtle"
            style={{ borderColor: 'var(--anki-border)', color: 'var(--anki-text-soft)' }}
          >
            <span>{filteredCards.length} cards shown</span>
            <span>Click a card to edit</span>
          </div>

          <div className="max-h-[540px] divide-y overflow-y-auto" style={{ borderColor: 'var(--anki-border)' }}>
            {filteredCards.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm" style={{ color: 'var(--anki-text-soft)' }}>
                No cards match the current filters.
              </div>
            ) : (
              filteredCards.map((card) => {
                const displayState = getDisplayCardState(card);
                const selected = selectedCard?.id === card.id;
                const deckName = deckNameById.get(card.deckId) ?? 'Deck';

                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setSelectedCardId(card.id)}
                    className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition hover:bg-sky-500/5"
                    style={{
                      borderColor: 'var(--anki-border)',
                      backgroundColor: selected ? 'var(--anki-accent-soft)' : undefined,
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {stripClozeSyntax(card.front)}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--anki-text-soft)' }}>
                        <span>{deckName}</span>
                        <span>·</span>
                        <span className="capitalize">{card.type}</span>
                        {card.fsrs.stability > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-mono">
                              S:{card.fsrs.stability.toFixed(1)}d D:{card.fsrs.difficulty.toFixed(1)}
                            </span>
                          </>
                        )}
                        {isLeechCard(card) && (
                          <span className="font-semibold text-rose-500">Leech</span>
                        )}
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${
                        stateBadges[displayState] ?? ''
                      }`}
                    >
                      {displayState}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Note & Cloze Editor Inspector */}
        <section className="anki-surface rounded-2xl p-4 sm:p-5 lg:col-span-5">
          {!selectedCard ? (
            <div className="py-16 text-center text-sm" style={{ color: 'var(--anki-text-soft)' }}>
              Select a flashcard to inspect or edit its fields.
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold tracking-tight">Note &amp; Cloze Editor</h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onAskAiMnemonic(selectedCard)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-sky-600 transition hover:bg-sky-500/10 dark:text-sky-400"
                    title="Explain & generate mnemonic with AI Tutor"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Mnemonic</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleSuspend(selectedCard.id)}
                    className="rounded-lg p-1.5 transition hover:bg-slate-500/10"
                    style={{ color: 'var(--anki-text-muted)' }}
                    title={selectedCard.suspended ? 'Unsuspend card' : 'Suspend card'}
                  >
                    {selectedCard.suspended ? (
                      <PlayCircle className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <PauseCircle className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onResetCardFsrs(selectedCard.id)}
                    className="rounded-lg p-1.5 transition hover:bg-slate-500/10"
                    style={{ color: 'var(--anki-text-muted)' }}
                    title="Reset FSRS scheduling to New"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCard(selectedCard.id)}
                    className="rounded-lg p-1.5 text-rose-500 transition hover:bg-rose-500/10"
                    title="Delete card"
                    aria-label="Delete card"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium" htmlFor="edit-deck">
                    Deck
                  </label>
                  <select
                    id="edit-deck"
                    value={editDeckId}
                    onChange={(e) => setEditDeckId(e.target.value)}
                    className="anki-input w-full px-2.5 py-1.5 text-xs"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium" htmlFor="edit-type">
                    Note Type
                  </label>
                  <select
                    id="edit-type"
                    value={editType}
                    onChange={(e) => setEditType(e.target.value as CardType)}
                    className="anki-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="basic">Basic</option>
                    <option value="reversed">Reversed</option>
                    <option value="cloze">Cloze Deletion</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium" htmlFor="edit-front">
                    Front {editType === 'cloze' ? '(supports {{c1::answer::hint}})' : ''}
                  </label>
                  <button
                    type="button"
                    onClick={handleWrapCloze}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                  >
                    <Braces className="h-3 w-3" />
                    <span>Wrap Cloze</span>
                  </button>
                </div>
                <textarea
                  ref={frontRef}
                  id="edit-front"
                  rows={3}
                  value={editFront}
                  onChange={(e) => setEditFront(e.target.value)}
                  className="anki-input w-full px-3 py-2 text-sm"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium" htmlFor="edit-back">
                  Back / Extra Context
                </label>
                <textarea
                  id="edit-back"
                  rows={3}
                  value={editBack}
                  onChange={(e) => setEditBack(e.target.value)}
                  className="anki-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium" htmlFor="edit-mnemonic">
                  Mnemonic (optional)
                </label>
                <textarea
                  id="edit-mnemonic"
                  rows={2}
                  value={editMnemonic}
                  onChange={(e) => setEditMnemonic(e.target.value)}
                  placeholder="Memory hook or visual anchor..."
                  className="anki-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium" htmlFor="edit-tags">
                  Tags (space-separated)
                </label>
                <input
                  id="edit-tags"
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="raft consensus grammar"
                  className="anki-input w-full px-3 py-1.5 text-sm"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
                  Reps: {selectedCard.fsrs.reps} · Lapses: {selectedCard.fsrs.lapses}
                </span>
                <div className="flex items-center gap-2">
                  {savedFeedback && (
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      Saved
                    </span>
                  )}
                  <button
                    type="submit"
                    className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
