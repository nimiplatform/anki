import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toLocalDateKey } from '@/core/analytics';
import { createCardsFromNoteDraft } from '@/core/cloze';
import { computeDeckCounts, normalizeDeckName } from '@/core/deckTree';
import { createInitialFsrsState, reviewCard } from '@/core/fsrs';
import type { ImportedCollectionPayload } from '@/core/portability';
import {
  loadAnkiWorkspace,
  loadThemePreference,
  saveAnkiWorkspace,
  saveThemePreference,
  type ThemePreference,
} from '@/core/storage';
import type {
  AnkiWorkspaceState,
  CardType,
  Deck,
  Flashcard,
  FsrsRating,
  NoteDraftInput,
} from '@/core/types';
import { attachAnkiIntegrationProvider } from '@/nimi/decks-provider';
import { attachPassiveNimiLifecycle } from '@/nimi/runtime';
import type { GeneratedFlashcardItem } from '@/nimi/tutor';
import { AiTutorDrawer, type AiTutorMode } from './components/AiTutorDrawer';
import { BrowserView } from './components/BrowserView';
import { DecksView } from './components/DecksView';
import { NoteEditorModal } from './components/NoteEditorModal';
import { PortabilityModal } from './components/PortabilityModal';
import { StatsView } from './components/StatsView';
import { StudyView } from './components/StudyView';
import { TopNavBar, type StudioTab } from './components/TopNavBar';

export function App() {
  const [workspace, setWorkspace] = useState<AnkiWorkspaceState>(() =>
    loadAnkiWorkspace(),
  );
  const [activeTab, setActiveTab] = useState<StudioTab>('decks');
  const [studyDeckTarget, setStudyDeckTarget] = useState<string | null>(
    workspace.activeDeckId,
  );
  const [browserSelectedCardId, setBrowserSelectedCardId] = useState<string | null>(
    null,
  );
  const [addNoteOpen, setAddNoteOpen] = useState(false);
  const [addNoteDefaultDeckId, setAddNoteDefaultDeckId] = useState<string>(
    workspace.decks[0]?.id ?? '',
  );
  const [portabilityOpen, setPortabilityOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiDrawerMode, setAiDrawerMode] = useState<AiTutorMode>('generate');
  const [mnemonicCard, setMnemonicCard] = useState<Flashcard | null>(null);
  const [theme, setTheme] = useState<ThemePreference>(() => loadThemePreference());

  const workspaceRef = useRef<AnkiWorkspaceState>(workspace);
  workspaceRef.current = workspace;

  // Persist local decks, cards, FSRS scheduling, and review logs on every change
  useEffect(() => {
    saveAnkiWorkspace(workspace);
  }, [workspace]);

  // Apply surface_tone preference (auto / light / dark)
  useEffect(() => {
    saveThemePreference(theme);
    const root = document.documentElement;
    if (theme === 'auto') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
  }, [theme]);

  // Passive Nimi lifecycle & cross-app io.github.nimiplatform.anki.decks.v1 provider
  useEffect(() => {
    const detachLifecycle = attachPassiveNimiLifecycle({
      // Local decks, flashcards, and review logs are NEVER wiped on transient disconnect
    });

    const detachProvider = attachAnkiIntegrationProvider({
      store: {
        readState: () => workspaceRef.current,
        writeState: (next) => {
          workspaceRef.current = next;
          saveAnkiWorkspace(next);
          setWorkspace(next);
        },
      },
    });

    return () => {
      detachLifecycle();
      detachProvider();
    };
  }, []);

  const globalCounts = useMemo(
    () => computeDeckCounts(workspace.cards),
    [workspace.cards],
  );

  const reviewsToday = useMemo(() => {
    const todayKey = toLocalDateKey(new Date());
    return workspace.reviewLogs.filter(
      (log) => toLocalDateKey(new Date(log.reviewedAt)) === todayKey,
    ).length;
  }, [workspace.reviewLogs]);

  const handleStudyDeck = useCallback((deckIdOrPath: string) => {
    setStudyDeckTarget(deckIdOrPath);
    setActiveTab('study');
  }, []);

  const handleCreateDeck = useCallback((rawName: string, description: string) => {
    const name = normalizeDeckName(rawName);
    if (!name) return;
    setWorkspace((prev) => {
      if (prev.decks.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
        return prev;
      }
      const created: Deck = {
        id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        description: description || 'Custom spaced repetition deck',
        dailyNewLimit: 20,
        dailyReviewLimit: 200,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        decks: [...prev.decks, created],
        activeDeckId: created.id,
      };
    });
  }, []);

  const handleAddNote = useCallback((draft: NoteDraftInput) => {
    const newCards = createCardsFromNoteDraft(draft, new Date());
    setWorkspace((prev) => ({
      ...prev,
      cards: [...prev.cards, ...newCards],
    }));
  }, []);

  const handleGradeCard = useCallback(
    (cardId: string, rating: FsrsRating, reviewDurationMs: number) => {
      setWorkspace((prev) => {
        const target = prev.cards.find((c) => c.id === cardId);
        if (!target) return prev;
        const { card: updatedCard, log } = reviewCard(
          target,
          rating,
          new Date(),
          reviewDurationMs,
          prev.fsrsConfig,
        );
        return {
          ...prev,
          cards: prev.cards.map((c) => (c.id === cardId ? updatedCard : c)),
          reviewLogs: [...prev.reviewLogs, log],
        };
      });
    },
    [],
  );

  const handleUpdateCard = useCallback(
    (
      cardId: string,
      patch: {
        readonly deckId: string;
        readonly type: CardType;
        readonly front: string;
        readonly back: string;
        readonly tags: readonly string[];
        readonly mnemonic?: string;
      },
    ) => {
      const nowIso = new Date().toISOString();
      setWorkspace((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === cardId
            ? {
                ...c,
                deckId: patch.deckId,
                type: patch.type,
                front: patch.front,
                back: patch.back,
                tags: patch.tags,
                mnemonic: patch.mnemonic,
                clozeIndex: patch.type === 'cloze' ? c.clozeIndex ?? 1 : undefined,
                updatedAt: nowIso,
              }
            : c,
        ),
      }));
    },
    [],
  );

  const handleToggleSuspend = useCallback((cardId: string) => {
    const nowIso = new Date().toISOString();
    setWorkspace((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === cardId
          ? { ...c, suspended: !c.suspended, updatedAt: nowIso }
          : c,
      ),
    }));
  }, []);

  const handleResetCardFsrs = useCallback((cardId: string) => {
    const now = new Date();
    setWorkspace((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === cardId
          ? {
              ...c,
              fsrs: createInitialFsrsState(now),
              updatedAt: now.toISOString(),
            }
          : c,
      ),
    }));
  }, []);

  const handleDeleteCard = useCallback((cardId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      cards: prev.cards.filter((c) => c.id !== cardId),
    }));
  }, []);

  const handleUpdateDesiredRetention = useCallback((desiredRetention: number) => {
    const clamped = Math.min(0.97, Math.max(0.8, Math.round(desiredRetention * 100) / 100));
    setWorkspace((prev) => ({
      ...prev,
      fsrsConfig: {
        ...prev.fsrsConfig,
        desiredRetention: clamped,
      },
    }));
  }, []);

  const handleImportMerged = useCallback((payload: ImportedCollectionPayload) => {
    setWorkspace((prev) => ({
      ...prev,
      decks: payload.decks,
      cards: [...prev.cards, ...payload.cards],
      reviewLogs: [...prev.reviewLogs, ...payload.reviewLogs],
    }));
  }, []);

  const handleAddGeneratedCards = useCallback(
    (
      target: { readonly deckId?: string; readonly deckName: string },
      items: readonly GeneratedFlashcardItem[],
    ) => {
      const now = new Date();
      setWorkspace((prev) => {
        let nextDecks = [...prev.decks];
        let deck = target.deckId
          ? nextDecks.find((d) => d.id === target.deckId)
          : undefined;
        if (!deck) {
          const normName = normalizeDeckName(target.deckName) || 'AI Generated Deck';
          deck = nextDecks.find(
            (d) => d.name.toLowerCase() === normName.toLowerCase(),
          );
          if (!deck) {
            deck = {
              id: `deck_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
              name: normName,
              description: 'Generated with AI Flashcard Tutor',
              dailyNewLimit: 20,
              dailyReviewLimit: 200,
              createdAt: now.toISOString(),
            };
            nextDecks = [...nextDecks, deck];
          }
        }

        const insertedCards: Flashcard[] = [];
        for (const item of items) {
          const created = createCardsFromNoteDraft(
            {
              deckId: deck.id,
              type: item.type,
              front: item.front,
              back: item.back,
              tags: item.tags,
              mnemonic: item.mnemonic || undefined,
            },
            now,
          );
          insertedCards.push(...created);
        }

        return {
          ...prev,
          decks: nextDecks,
          cards: [...prev.cards, ...insertedCards],
          activeDeckId: deck.id,
        };
      });
    },
    [],
  );

  const handleApplyMnemonicToCard = useCallback((cardId: string, mnemonic: string) => {
    const nowIso = new Date().toISOString();
    setWorkspace((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === cardId ? { ...c, mnemonic, updatedAt: nowIso } : c,
      ),
    }));
  }, []);

  const handleAskAiMnemonic = useCallback((card: Flashcard) => {
    setMnemonicCard(card);
    setAiDrawerMode('mnemonic');
    setAiDrawerOpen(true);
  }, []);

  const handleCycleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'auto' ? 'light' : prev === 'light' ? 'dark' : 'auto'));
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <TopNavBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        totalCardCount={workspace.cards.length}
        dueCount={globalCounts.dueTotal}
        onOpenAddNote={() => {
          setAddNoteDefaultDeckId(
            studyDeckTarget && workspace.decks.some((d) => d.id === studyDeckTarget)
              ? studyDeckTarget
              : workspace.decks[0]?.id ?? '',
          );
          setAddNoteOpen(true);
        }}
        onOpenPortability={() => setPortabilityOpen(true)}
        onToggleAiDrawer={() => {
          setAiDrawerMode('generate');
          setAiDrawerOpen((open) => !open);
        }}
        aiDrawerOpen={aiDrawerOpen}
        theme={theme}
        onCycleTheme={handleCycleTheme}
      />

      <main className="flex-1 pb-12">
        {activeTab === 'decks' && (
          <DecksView
            decks={workspace.decks}
            cards={workspace.cards}
            activeDeckId={studyDeckTarget}
            reviewsToday={reviewsToday}
            desiredRetention={workspace.fsrsConfig.desiredRetention}
            onStudyDeck={handleStudyDeck}
            onCreateDeck={handleCreateDeck}
            onOpenAddNote={(deckId) => {
              setAddNoteDefaultDeckId(deckId ?? workspace.decks[0]?.id ?? '');
              setAddNoteOpen(true);
            }}
            onOpenStats={() => setActiveTab('stats')}
          />
        )}

        {activeTab === 'study' && (
          <StudyView
            decks={workspace.decks}
            cards={workspace.cards}
            activeDeckTarget={studyDeckTarget}
            fsrsConfig={workspace.fsrsConfig}
            onSelectDeckTarget={setStudyDeckTarget}
            onGradeCard={handleGradeCard}
            onToggleSuspend={handleToggleSuspend}
            onEditCardInBrowser={(cardId) => {
              setBrowserSelectedCardId(cardId);
              setActiveTab('browse');
            }}
            onAskAiMnemonic={handleAskAiMnemonic}
            onOpenDecks={() => setActiveTab('decks')}
            keyboardDisabled={addNoteOpen || portabilityOpen || aiDrawerOpen}
          />
        )}

        {activeTab === 'browse' && (
          <BrowserView
            decks={workspace.decks}
            cards={workspace.cards}
            initialSelectedCardId={browserSelectedCardId}
            onUpdateCard={handleUpdateCard}
            onToggleSuspend={handleToggleSuspend}
            onResetCardFsrs={handleResetCardFsrs}
            onDeleteCard={handleDeleteCard}
            onAskAiMnemonic={handleAskAiMnemonic}
          />
        )}

        {activeTab === 'stats' && (
          <StatsView
            cards={workspace.cards}
            reviewLogs={workspace.reviewLogs}
            fsrsConfig={workspace.fsrsConfig}
            onUpdateDesiredRetention={handleUpdateDesiredRetention}
          />
        )}
      </main>

      {addNoteOpen && (
        <NoteEditorModal
          decks={workspace.decks}
          defaultDeckId={addNoteDefaultDeckId}
          onAddNote={handleAddNote}
          onClose={() => setAddNoteOpen(false)}
        />
      )}

      {portabilityOpen && (
        <PortabilityModal
          workspace={workspace}
          onImportMerged={handleImportMerged}
          onClose={() => setPortabilityOpen(false)}
        />
      )}

      <AiTutorDrawer
        open={aiDrawerOpen}
        initialMode={aiDrawerMode}
        decks={workspace.decks}
        cards={workspace.cards}
        selectedDeckId={studyDeckTarget}
        targetCardForMnemonic={mnemonicCard}
        onClose={() => setAiDrawerOpen(false)}
        onAddGeneratedCards={handleAddGeneratedCards}
        onApplyMnemonicToCard={handleApplyMnemonicToCard}
      />
    </div>
  );
}

export default App;
