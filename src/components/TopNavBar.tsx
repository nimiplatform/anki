import {
  BarChart3,
  BookOpen,
  Download,
  FolderKanban,
  Layers,
  Monitor,
  Moon,
  Plus,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { ThemePreference } from '@/core/storage';
import { AnkiLogo } from './AnkiLogo';

export type StudioTab = 'decks' | 'study' | 'browse' | 'stats';

export interface TopNavBarProps {
  readonly activeTab: StudioTab;
  readonly onSelectTab: (tab: StudioTab) => void;
  readonly totalCardCount: number;
  readonly dueCount: number;
  readonly onOpenAddNote: () => void;
  readonly onOpenPortability: () => void;
  readonly onToggleAiDrawer: () => void;
  readonly aiDrawerOpen: boolean;
  readonly theme: ThemePreference;
  readonly onCycleTheme: () => void;
}

export function TopNavBar({
  activeTab,
  onSelectTab,
  totalCardCount,
  dueCount,
  onOpenAddNote,
  onOpenPortability,
  onToggleAiDrawer,
  aiDrawerOpen,
  theme,
  onCycleTheme,
}: TopNavBarProps) {
  const navItems: readonly {
    readonly id: StudioTab;
    readonly label: string;
    readonly testId: string;
    readonly icon: typeof Layers;
    readonly badge?: number;
  }[] = [
    { id: 'decks', label: 'Decks', testId: 'anki-nav-decks', icon: Layers },
    {
      id: 'study',
      label: 'Study',
      testId: 'anki-nav-study',
      icon: BookOpen,
      badge: dueCount > 0 ? dueCount : undefined,
    },
    { id: 'browse', label: 'Browse', testId: 'anki-nav-browse', icon: FolderKanban },
    { id: 'stats', label: 'Stats', testId: 'anki-nav-stats', icon: BarChart3 },
  ];

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--anki-surface) 90%, transparent)',
        borderColor: 'var(--anki-border)',
      }}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onSelectTab('decks')}
            className="flex items-center gap-2.5 rounded-lg py-1 pr-2 text-left transition hover:opacity-90"
          >
            <AnkiLogo size={28} />
            <div className="flex items-baseline gap-2">
              <span className="text-base font-bold tracking-tight">Anki</span>
              <span
                className="hidden rounded-full px-2 py-0.5 text-xs font-semibold sm:inline-flex"
                style={{
                  backgroundColor: 'var(--anki-accent-soft)',
                  color: 'var(--anki-accent-ink)',
                }}
                title="Total flashcards in your local collection"
              >
                <span data-testid="anki-card-count">{totalCardCount}</span>
                <span className="ml-1 font-normal opacity-80">cards</span>
              </span>
            </div>
          </button>
        </div>

        {/* Center Navigation */}
        <nav className="flex items-center gap-1" aria-label="Primary studio navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => onSelectTab(item.id)}
                className="relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition"
                style={{
                  backgroundColor: active ? 'var(--anki-accent-soft)' : 'transparent',
                  color: active ? 'var(--anki-accent-ink)' : 'var(--anki-text-muted)',
                }}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span className="ml-0.5 rounded-full bg-sky-500 px-1.5 py-0.2 text-[11px] font-semibold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAddNote}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
            style={{
              backgroundColor: 'var(--anki-surface-subtle)',
              color: 'var(--anki-text)',
              border: '1px solid var(--anki-border-strong)',
            }}
            title="Add new Basic, Reversed, or Cloze note"
          >
            <Plus className="h-3.5 w-3.5 text-sky-500" />
            <span className="hidden md:inline">Add</span>
          </button>

          <button
            type="button"
            onClick={onOpenPortability}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition hover:opacity-90"
            style={{
              backgroundColor: 'transparent',
              color: 'var(--anki-text-muted)',
              border: '1px solid var(--anki-border)',
            }}
            title="Import or export Anki TSV, CSV, or JSON decks"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Import / Export</span>
          </button>

          <button
            type="button"
            data-testid="anki-open-ai-btn"
            onClick={onToggleAiDrawer}
            aria-expanded={aiDrawerOpen}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-105"
            style={{
              background: aiDrawerOpen
                ? 'linear-gradient(135deg, #2563eb, #0284c7)'
                : 'linear-gradient(135deg, #0ea5e9, #2563eb)',
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI Tutor</span>
          </button>

          <button
            type="button"
            onClick={onCycleTheme}
            aria-label={`Switch color theme (currently ${theme})`}
            title={`Theme: ${theme} (click to cycle)`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition hover:opacity-80"
            style={{
              borderColor: 'var(--anki-border)',
              color: 'var(--anki-text-muted)',
            }}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
