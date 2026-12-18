import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Flame,
  FolderPlus,
  Play,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { buildDeckTree, computeDeckCounts, type DeckTreeNode } from '@/core/deckTree';
import type { Deck, Flashcard } from '@/core/types';

export interface DecksViewProps {
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly activeDeckId: string | null;
  readonly reviewsToday: number;
  readonly desiredRetention: number;
  readonly onStudyDeck: (deckIdOrPath: string) => void;
  readonly onCreateDeck: (name: string, description: string) => void;
  readonly onOpenAddNote: (deckId?: string) => void;
  readonly onOpenStats: () => void;
}

export function DecksView({
  decks,
  cards,
  activeDeckId,
  reviewsToday,
  desiredRetention,
  onStudyDeck,
  onCreateDeck,
  onOpenAddNote,
  onOpenStats,
}: DecksViewProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [creatingDeck, setCreatingDeck] = useState(false);
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');

  const tree = buildDeckTree(decks, cards);
  const globalCounts = computeDeckCounts(cards);

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDeckName.trim();
    if (!trimmed) return;
    onCreateDeck(trimmed, newDeckDesc.trim());
    setNewDeckName('');
    setNewDeckDesc('');
    setCreatingDeck(false);
  };

  const renderNode = (node: DeckTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = Boolean(collapsed[node.key]);
    const isSelected = node.deck?.id === activeDeckId;
    const studyTarget = node.deck ? node.deck.id : node.fullName;

    return (
      <div key={node.key}>
        <div
          className="group flex items-center justify-between gap-3 border-b px-4 py-3 transition hover:bg-sky-500/5"
          style={{
            borderColor: 'var(--anki-border)',
            paddingLeft: `${1 + node.depth * 1.45}rem`,
            backgroundColor: isSelected ? 'var(--anki-accent-soft)' : undefined,
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleCollapse(node.key)}
                aria-label={isCollapsed ? `Expand ${node.segment}` : `Collapse ${node.segment}`}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-slate-500/10"
                style={{ color: 'var(--anki-text-soft)' }}
              >
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="inline-block h-6 w-6 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => onStudyDeck(studyTarget)}
              className="min-w-0 flex-1 text-left"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`truncate text-sm ${
                    node.depth === 0 ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  {node.segment}
                </span>
                {node.deck && node.depth > 0 && (
                  <span
                    className="hidden text-xs lg:inline"
                    style={{ color: 'var(--anki-text-soft)' }}
                  >
                    {node.deck.description}
                  </span>
                )}
              </div>
            </button>
          </div>

          {/* Authentic Anki New / Learn / Due counts */}
          <div className="flex items-center gap-3 sm:gap-5">
            <div className="grid grid-cols-3 gap-3 text-right text-xs font-semibold tabular-nums sm:w-36 sm:gap-4">
              <span
                className={node.counts.newCount > 0 ? 'text-blue-600 dark:text-sky-400' : 'opacity-35'}
                title="New cards"
              >
                {node.counts.newCount}
              </span>
              <span
                className={
                  node.counts.learningCount > 0 ? 'text-orange-600 dark:text-amber-400' : 'opacity-35'
                }
                title="Learning / Relearning due"
              >
                {node.counts.learningCount}
              </span>
              <span
                className={
                  node.counts.reviewDueCount > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'opacity-35'
                }
                title="Review cards due"
              >
                {node.counts.reviewDueCount}
              </span>
            </div>

            <div className="hidden w-12 text-right text-xs tabular-nums sm:block" style={{ color: 'var(--anki-text-soft)' }}>
              {node.counts.totalCount}
            </div>

            <div className="flex items-center gap-1.5">
              {node.deck && (
                <button
                  type="button"
                  onClick={() => onOpenAddNote(node.deck!.id)}
                  title={`Add card to ${node.fullName}`}
                  className="rounded-md p-1.5 opacity-60 transition hover:bg-sky-500/10 hover:opacity-100"
                  style={{ color: 'var(--anki-text-muted)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onStudyDeck(studyTarget)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                style={{
                  backgroundColor:
                    node.counts.dueTotal > 0 ? 'var(--anki-accent)' : 'var(--anki-surface-subtle)',
                  color: node.counts.dueTotal > 0 ? '#ffffff' : 'var(--anki-text-muted)',
                }}
              >
                <Play className="h-3 w-3" />
                <span>Study</span>
              </button>
            </div>
          </div>
        </div>

        {hasChildren && !isCollapsed && (
          <div>{node.children.map((child) => renderNode(child))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      {/* Studio Overview Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="anki-surface-flat rounded-xl p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--anki-text-soft)' }}>
            Due Now
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
              {globalCounts.dueTotal}
            </span>
            <span className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              across {decks.length} decks
            </span>
          </div>
        </div>

        <div className="anki-surface-flat rounded-xl p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--anki-text-soft)' }}>
            Queue Breakdown
          </div>
          <div className="mt-1.5 flex items-center gap-3 text-sm font-semibold tabular-nums">
            <span className="text-blue-600 dark:text-sky-400">{globalCounts.newCount} new</span>
            <span className="text-orange-600 dark:text-amber-400">
              {globalCounts.learningCount} lrn
            </span>
            <span className="text-emerald-600 dark:text-emerald-400">
              {globalCounts.reviewDueCount} rev
            </span>
          </div>
        </div>

        <div className="anki-surface-flat rounded-xl p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--anki-text-soft)' }}>
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            <span>Reviewed Today</span>
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{reviewsToday}</div>
        </div>

        <button
          type="button"
          onClick={onOpenStats}
          className="anki-surface-flat rounded-xl p-4 text-left transition hover:border-sky-400"
        >
          <div className="flex items-center justify-between text-xs font-medium" style={{ color: 'var(--anki-text-soft)' }}>
            <span>FSRS Target Retention</span>
            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold tabular-nums">
              {Math.round(desiredRetention * 100)}%
            </span>
            <span className="text-xs text-sky-600 dark:text-sky-400">Tune →</span>
          </div>
        </button>
      </section>

      {/* Hierarchical Deck List */}
      <section className="anki-surface overflow-hidden rounded-2xl">
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <div>
            <h1 className="text-base font-bold tracking-tight">Study Decks</h1>
            <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              Use <code className="rounded px-1 py-0.5 text-[11px] anki-subtle">Parent::Subdeck</code> naming for nested hierarchies.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCreatingDeck((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition hover:border-sky-400"
              style={{
                borderColor: 'var(--anki-border-strong)',
                color: 'var(--anki-text)',
              }}
            >
              <FolderPlus className="h-3.5 w-3.5 text-sky-500" />
              <span>Create Deck</span>
            </button>
          </div>
        </div>

        {creatingDeck && (
          <form
            onSubmit={handleCreateSubmit}
            className="flex flex-wrap items-end gap-3 border-b p-4 anki-subtle"
            style={{ borderColor: 'var(--anki-border)' }}
          >
            <div className="min-w-[210px] flex-1">
              <label className="mb-1 block text-xs font-medium" htmlFor="new-deck-name">
                Deck Path
              </label>
              <input
                id="new-deck-name"
                type="text"
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                placeholder="e.g. Languages::Japanese N2"
                className="anki-input w-full px-3 py-1.5 text-sm"
                required
              />
            </div>
            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-xs font-medium" htmlFor="new-deck-desc">
                Description (optional)
              </label>
              <input
                id="new-deck-desc"
                type="text"
                value={newDeckDesc}
                onChange={(e) => setNewDeckDesc(e.target.value)}
                placeholder="Focus area or textbook notes"
                className="anki-input w-full px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Save Deck
              </button>
              <button
                type="button"
                onClick={() => setCreatingDeck(false)}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--anki-border-strong)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Column Headers */}
        <div
          className="flex items-center justify-between border-b px-4 py-2 text-[11px] font-semibold uppercase tracking-wider anki-subtle"
          style={{
            borderColor: 'var(--anki-border)',
            color: 'var(--anki-text-soft)',
          }}
        >
          <span>Deck</span>
          <div className="flex items-center gap-3 sm:gap-5">
            <div className="grid grid-cols-3 gap-3 text-right sm:w-36 sm:gap-4">
              <span className="text-blue-600 dark:text-sky-400">New</span>
              <span className="text-orange-600 dark:text-amber-400">Learn</span>
              <span className="text-emerald-600 dark:text-emerald-400">Due</span>
            </div>
            <div className="hidden w-12 text-right sm:block">Total</div>
            <div className="w-[74px] text-right">Action</div>
          </div>
        </div>

        <div>{tree.map((node) => renderNode(node))}</div>
      </section>
    </div>
  );
}
