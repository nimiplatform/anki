import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Download,
  FolderOpen,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createHostAnkiClient,
  type AnkiCardSummary,
  type AnkiClient,
  type AnkiOverview,
  type RevlogResponse,
  type StudyNextResponse,
} from './api/anki-client';
import { startPassiveNimiLifecycleObserver } from './nimi/runtime';
import {
  FLASHCARD_TUTOR_SLOT_ID,
  runFlashcardTutor,
  type GeneratedFlashcardDraft,
} from './nimi/tutor';

type ActiveTab = 'decks' | 'study' | 'browse' | 'stats';

interface AppProps {
  readonly client?: AnkiClient;
}

export default function App({ client: providedClient }: AppProps) {
  const clientRef = useRef<AnkiClient>(providedClient ?? createHostAnkiClient());
  const client = clientRef.current;

  const [tab, setTab] = useState<ActiveTab>('decks');
  const [overview, setOverview] = useState<AnkiOverview | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Deck creation & note modal
  const [newDeckName, setNewDeckName] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<number>(1);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [notetypeName, setNotetypeName] = useState<'Basic' | 'Cloze'>('Basic');
  const [fieldFront, setFieldFront] = useState('');
  const [fieldBack, setFieldBack] = useState('');
  const [noteTags, setNoteTags] = useState('');

  // Study state
  const [studyState, setStudyState] = useState<StudyNextResponse | null>(null);
  const [answerShown, setAnswerShown] = useState(false);
  const [cardShownAt, setCardShownAt] = useState<number>(Date.now());
  const [studyBusy, setStudyBusy] = useState(false);

  // Browse & Stats
  const [searchQuery, setSearchQuery] = useState('');
  const [cards, setCards] = useState<readonly AnkiCardSummary[]>([]);
  const [revlog, setRevlog] = useState<RevlogResponse | null>(null);

  // .apkg Import/Export
  const apkgInputRef = useRef<HTMLInputElement | null>(null);
  const [exportLegacy, setExportLegacy] = useState(false);

  // Optional AI Flashcard Tutor (account-bound history cleared on session reset)
  const [aiOpen, setAiOpen] = useState(false);
  const [aiMode, setAiMode] = useState<'generate' | 'explain'>('generate');
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<readonly GeneratedFlashcardDraft[]>([]);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);

  useEffect(() => {
    const stop = startPassiveNimiLifecycleObserver({
      onSessionReset: () => {
        // Clear account-bound AI tutor history ONLY; never disturb the local SQLite collection.anki2.
        setAiDrafts([]);
        setAiExplanation(null);
      },
    });
    return () => stop();
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const next = await client.getOverview();
      setOverview(next);
      setBootError(null);
      if (next.decks.length > 0 && !next.decks.some((d) => d.id === selectedDeckId)) {
        setSelectedDeckId(next.decks[0]!.id);
      }
    } catch (error) {
      setBootError(error instanceof Error ? error.message : String(error));
    }
  }, [client, selectedDeckId]);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const loadStudyCard = useCallback(
    async (deckId: number) => {
      setStudyBusy(true);
      try {
        const next = await client.getNextStudyCard(deckId);
        setStudyState(next);
        setAnswerShown(false);
        setCardShownAt(Date.now());
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      } finally {
        setStudyBusy(false);
      }
    },
    [client],
  );

  const loadCards = useCallback(
    async (query: string) => {
      try {
        const list = await client.listCards(query);
        setCards(list);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
    },
    [client],
  );

  const loadStats = useCallback(async () => {
    try {
      const data = await client.getRevlog(200);
      setRevlog(data);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, [client]);

  const handleOpenStudy = async (deckId: number) => {
    setSelectedDeckId(deckId);
    setTab('study');
    await loadStudyCard(deckId);
  };

  const handleAnswer = async (rating: 1 | 2 | 3 | 4) => {
    const activeCard = studyState?.card;
    if (!activeCard || studyBusy) return;
    setStudyBusy(true);
    try {
      const elapsedMs = Math.max(200, Date.now() - cardShownAt);
      const result = await client.answerCard(activeCard.cardId, rating, elapsedMs);
      const ms = result.card.memoryState;
      setNotice(
        ms
          ? `Rated card #${result.card.cardId} — next interval: ${result.card.interval}d · FSRS S=${ms.stability.toFixed(2)} D=${ms.difficulty.toFixed(2)}`
          : `Rated card #${result.card.cardId} — reps=${result.card.reps}`,
      );
      await Promise.all([loadStudyCard(selectedDeckId), refreshOverview()]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setStudyBusy(false);
    }
  };

  const handleCreateDeck = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newDeckName.trim();
    if (!trimmed) return;
    try {
      const created = await client.createDeck(trimmed);
      setNewDeckName('');
      setSelectedDeckId(created.id);
      setNotice(`Created deck "${created.name}" in collection.anki2.`);
      await refreshOverview();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCreateNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!fieldFront.trim()) return;
    try {
      const tags = noteTags
        .split(/[\s,]+/u)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await client.createNote({
        deckId: selectedDeckId,
        notetypeName,
        fields: [fieldFront.trim(), fieldBack.trim()],
        tags,
      });
      setFieldFront('');
      setFieldBack('');
      setNoteTags('');
      setNoteModalOpen(false);
      setNotice(`Added note #${res.noteId} (${res.cardsCreated} card(s) created via rslib).`);
      await refreshOverview();
      if (tab === 'browse') await loadCards(searchQuery);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportApkg = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await client.importApkg(bytes, true);
      if (res.overview) setOverview(res.overview);
      else await refreshOverview();
      setNotice(
        `Imported ${file.name}: ${res.importLog.addedNotes} added, ${res.importLog.updatedNotes} updated, ${res.importLog.duplicateNotes} duplicate notes.`,
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleExportApkg = async (deckName?: string) => {
    try {
      const bytes = await client.exportApkg({
        deckName,
        withScheduling: true,
        legacy: exportLegacy,
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      const safeName = (deckName || 'anki-collection').replace(/[^a-z0-9._-]+/giu, '-');
      anchor.download = `${safeName}.apkg`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice(`Exported ${anchor.download} (${bytes.byteLength.toLocaleString()} bytes) with FSRS scheduling.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleToggleFsrs = async () => {
    if (!overview) return;
    try {
      const next = await client.setFsrsEnabled(!overview.fsrsEnabled);
      setOverview({ ...overview, fsrsEnabled: next.fsrsEnabled });
      setNotice(next.fsrsEnabled ? 'Upstream FSRS-6 scheduler enabled.' : 'Switched to SM-2 scheduler.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleRunAiTutor = async (event: React.FormEvent) => {
    event.preventDefault();
    if (aiBusy || !aiInput.trim()) return;
    setAiBusy(true);
    try {
      const result = await runFlashcardTutor(aiMode, aiInput);
      if (result.status === 'ok') {
        if (aiMode === 'generate') {
          setAiDrafts(result.cards);
          setAiExplanation(null);
        } else {
          setAiExplanation(result.explanation ?? '');
        }
      } else if (result.status === 'connection-required') {
        if (!result.prompted) {
          setNotice('Connect Nimi in Nimi Center to run the AI Flashcard Tutor.');
        }
      } else if (result.status === 'error') {
        setNotice(result.message);
      }
    } finally {
      setAiBusy(false);
    }
  };

  const handleSaveAiDraft = async (draft: GeneratedFlashcardDraft, idx: number) => {
    try {
      await client.createNote({
        deckId: selectedDeckId,
        notetypeName: draft.notetypeName,
        fields: [draft.front, draft.back],
        tags: draft.tags,
      });
      setAiDrafts((prev) => prev.filter((_, i) => i !== idx));
      setNotice(`Saved AI ${draft.notetypeName} card into real Anki SQLite collection.`);
      await refreshOverview();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  if (bootError) {
    return (
      <main className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-slate-100">
        <h1 className="text-base font-semibold">Anki rslib engine failed to start</h1>
        <code className="max-w-xl rounded bg-slate-900 px-3 py-2 text-xs text-rose-300">{bootError}</code>
        <button
          type="button"
          onClick={() => void refreshOverview()}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
        >
          Retry Connection
        </button>
      </main>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-4 py-2.5">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-sky-600 text-xs font-bold text-white">
              A
            </span>
            <div>
              <div className="text-sm font-semibold leading-tight">Anki</div>
              <div className="text-[10px] text-slate-400">
                {overview ? `rslib SQLite · FSRS ${overview.fsrsVersion}` : 'Starting rslib…'}
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1 text-xs">
            {(
              [
                ['decks', 'Decks', Layers],
                ['study', 'Study', BookOpen],
                ['browse', 'Browse', Search],
                ['stats', 'Stats', BarChart3],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTab(key);
                  if (key === 'study') void loadStudyCard(selectedDeckId);
                  if (key === 'browse') void loadCards(searchQuery);
                  if (key === 'stats') void loadStats();
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium ${
                  tab === key
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <input
            ref={apkgInputRef}
            type="file"
            accept=".apkg"
            onChange={handleImportApkg}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setNoteModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 font-medium text-white hover:bg-emerald-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Note
          </button>
          <button
            type="button"
            onClick={() => apkgInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-100 hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            Import .apkg
          </button>
          <button
            type="button"
            onClick={() => void handleExportApkg()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-100 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export .apkg
          </button>
          <button
            type="button"
            onClick={() => setAiOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-950/60 px-2.5 py-1.5 font-medium text-sky-200 hover:bg-sky-900/60"
          >
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            AI Tutor
          </button>
        </div>
      </header>

      {notice ? (
        <div
          role="status"
          className="flex items-center justify-between border-b border-sky-800/60 bg-sky-950/50 px-4 py-1.5 text-xs text-sky-200"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <main className="flex-1 overflow-y-auto p-6">
        {tab === 'decks' && overview ? (
          <div className="mx-auto max-w-4xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center gap-6 text-xs">
                <div>
                  <div className="text-slate-400">Notes</div>
                  <div className="font-mono text-lg font-semibold">{overview.totalNotes}</div>
                </div>
                <div>
                  <div className="text-slate-400">Cards</div>
                  <div className="font-mono text-lg font-semibold">{overview.totalCards}</div>
                </div>
                <div>
                  <div className="text-slate-400">Reviews Today</div>
                  <div className="font-mono text-lg font-semibold text-emerald-400">
                    {overview.reviewsToday}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">SQLite Revlog</div>
                  <div className="font-mono text-lg font-semibold">{overview.totalRevlogs}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void handleToggleFsrs()}
                  className={`rounded-md border px-2.5 py-1 font-medium ${
                    overview.fsrsEnabled
                      ? 'border-emerald-500/50 bg-emerald-950/60 text-emerald-300'
                      : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  {overview.fsrsEnabled ? 'FSRS-6 Active' : 'SM-2 Active'}
                </button>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={exportLegacy}
                    onChange={(e) => setExportLegacy(e.target.checked)}
                  />
                  Legacy .apkg
                </label>
                <button
                  type="button"
                  onClick={() => void client.openDataDir()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Collection Folder
                </button>
              </div>
            </div>

            <form onSubmit={handleCreateDeck} className="flex gap-2">
              <input
                type="text"
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                placeholder="New deck name (supports nested e.g. Languages::Japanese)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Create Deck
              </button>
            </form>

            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Deck</th>
                    <th className="px-3 py-2.5 text-right font-medium text-sky-400">New</th>
                    <th className="px-3 py-2.5 text-right font-medium text-amber-400">Learn</th>
                    <th className="px-3 py-2.5 text-right font-medium text-emerald-400">Due</th>
                    <th className="px-3 py-2.5 text-right font-medium">Total</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.decks.map((deck) => (
                    <tr key={deck.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-medium text-slate-100">
                        <span style={{ paddingLeft: `${Math.max(0, deck.level - 1) * 16}px` }}>
                          {deck.name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-sky-400">{deck.newCount}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-amber-400">
                        {deck.learnCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-emerald-400">
                        {deck.reviewCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-400">
                        {deck.totalIncludingChildren}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleOpenStudy(deck.id)}
                            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                          >
                            Study
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleExportApkg(deck.fullName)}
                            className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            .apkg
                          </button>
                          {deck.id !== 1 ? (
                            <button
                              type="button"
                              aria-label={`Delete deck ${deck.fullName}`}
                              onClick={() => void client.deleteDeck(deck.id).then(refreshOverview)}
                              className="rounded p-1 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {tab === 'study' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {studyState?.card ? (
              <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/80 p-6">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{studyState.card.deckName}</span>
                  <div className="flex items-center gap-3 font-mono">
                    <span className="text-sky-400">New {studyState.counts.newCount}</span>
                    <span className="text-amber-400">Learn {studyState.counts.learningCount}</span>
                    <span className="text-emerald-400">Due {studyState.counts.reviewCount}</span>
                  </div>
                </div>

                {studyState.card.memoryState ? (
                  <div className="flex items-center gap-4 rounded-lg bg-slate-950/80 px-3 py-1.5 font-mono text-[11px] text-slate-400">
                    <span>FSRS Stability: {studyState.card.memoryState.stability.toFixed(2)}d</span>
                    <span>Difficulty: {studyState.card.memoryState.difficulty.toFixed(2)}</span>
                    <span>Reps: {studyState.card.reps}</span>
                  </div>
                ) : null}

                <div
                  className="min-h-[120px] rounded-lg border border-slate-800 bg-slate-950 p-5 text-base leading-relaxed text-slate-100"
                  dangerouslySetInnerHTML={{
                    __html: answerShown ? studyState.card.answerHtml : studyState.card.questionHtml,
                  }}
                />

                {!answerShown ? (
                  <button
                    type="button"
                    onClick={() => setAnswerShown(true)}
                    className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-semibold text-white hover:bg-sky-500"
                  >
                    Show Answer
                  </button>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        [1, 'Again', studyState.card.buttonLabels.again, 'bg-rose-700 hover:bg-rose-600'],
                        [2, 'Hard', studyState.card.buttonLabels.hard, 'bg-amber-700 hover:bg-amber-600'],
                        [3, 'Good', studyState.card.buttonLabels.good, 'bg-emerald-700 hover:bg-emerald-600'],
                        [4, 'Easy', studyState.card.buttonLabels.easy, 'bg-sky-700 hover:bg-sky-600'],
                      ] as const
                    ).map(([rating, label, intervalLabel, cls]) => (
                      <button
                        key={rating}
                        type="button"
                        disabled={studyBusy}
                        onClick={() => void handleAnswer(rating)}
                        className={`flex flex-col items-center rounded-lg py-2.5 text-white disabled:opacity-40 ${cls}`}
                      >
                        <span className="text-xs font-semibold">{label}</span>
                        <span className="font-mono text-[11px] opacity-90">{intervalLabel}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-10 text-center">
                <h2 className="text-base font-semibold text-slate-100">Queue complete for this deck</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Add notes, import a real .apkg deck, or pick another deck to keep studying.
                </p>
              </div>
            )}
          </div>
        ) : null}

        {tab === 'browse' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadCards(searchQuery);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='Real Anki search syntax (e.g. deck:"Default", tag:biology, is:due)'
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Search
              </button>
            </form>
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Front</th>
                    <th className="px-3 py-2">Deck</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2 text-right">Interval</th>
                    <th className="px-3 py-2 text-right">Reps</th>
                    <th className="px-3 py-2 text-right">FSRS S / D</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {cards.map((card) => (
                    <tr key={card.cardId} className="hover:bg-slate-800/40">
                      <td className="max-w-xs truncate px-3 py-2 text-slate-100">
                        {card.fields[0] ?? ''}
                      </td>
                      <td className="px-3 py-2 text-slate-300">{card.deckName}</td>
                      <td className="px-3 py-2 text-slate-400">{card.notetypeName}</td>
                      <td className="px-3 py-2 text-right font-mono">{card.interval}d</td>
                      <td className="px-3 py-2 text-right font-mono">{card.reps}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400">
                        {card.memoryState
                          ? `${card.memoryState.stability.toFixed(1)} / ${card.memoryState.difficulty.toFixed(1)}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            void client
                              .deleteNote(card.noteId)
                              .then(() => Promise.all([loadCards(searchQuery), refreshOverview()]))
                          }
                          className="rounded p-1 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {tab === 'stats' ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="text-slate-400">Persisted SQLite Reviews</div>
                <div className="mt-1 font-mono text-2xl font-bold">{revlog?.rows.length ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="text-slate-400">Pass Rate (Hard/Good/Easy)</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
                  {revlog ? `${revlog.passRatePct}%` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="text-slate-400">Collection Database</div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-300">
                  {overview?.collectionPath ?? '—'}
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Card ID</th>
                    <th className="px-3 py-2">Rating</th>
                    <th className="px-3 py-2 text-right">Interval (s)</th>
                    <th className="px-3 py-2 text-right">Time</th>
                    <th className="px-3 py-2 text-right">FSRS S / D</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {(revlog?.rows ?? []).slice(0, 50).map((row) => (
                    <tr key={`${row.cardId}-${row.id}`}>
                      <td className="px-3 py-2 font-mono">{row.cardId}</td>
                      <td className="px-3 py-2">
                        {(['', 'Again', 'Hard', 'Good', 'Easy'] as const)[row.ease] ?? row.ease}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{row.ivl}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.timeMs}ms</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400">
                        {row.memoryState
                          ? `${row.memoryState.stability.toFixed(2)} / ${row.memoryState.difficulty.toFixed(2)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </main>

      {noteModalOpen ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleCreateNote}
            className="w-full max-w-lg space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Add Note to Real Anki Collection</h2>
              <button type="button" onClick={() => setNoteModalOpen(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={selectedDeckId}
                onChange={(e) => setSelectedDeckId(Number(e.target.value))}
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                {(overview?.decks ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
              <select
                value={notetypeName}
                onChange={(e) => setNotetypeName(e.target.value as 'Basic' | 'Cloze')}
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                <option value="Basic">Basic</option>
                <option value="Cloze">Cloze</option>
              </select>
            </div>
            <textarea
              value={fieldFront}
              onChange={(e) => setFieldFront(e.target.value)}
              rows={3}
              placeholder={
                notetypeName === 'Cloze'
                  ? 'Text with {{c1::cloze deletion}}'
                  : 'Front of flashcard'
              }
              className="w-full rounded-md border border-slate-700 bg-slate-950 p-2 text-slate-100"
            />
            <textarea
              value={fieldBack}
              onChange={(e) => setFieldBack(e.target.value)}
              rows={3}
              placeholder={notetypeName === 'Cloze' ? 'Back Extra (optional)' : 'Back of flashcard'}
              className="w-full rounded-md border border-slate-700 bg-slate-950 p-2 text-slate-100"
            />
            <input
              type="text"
              value={noteTags}
              onChange={(e) => setNoteTags(e.target.value)}
              placeholder="Tags (space-separated)"
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteModalOpen(false)}
                className="rounded-md border border-slate-700 px-3 py-1.5 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-500"
              >
                Save Note
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {aiOpen ? (
        <aside
          aria-label="AI Flashcard Tutor Drawer"
          className="fixed top-14 right-3 bottom-3 z-30 flex w-[360px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950/95 text-xs shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-400" />
              <span className="font-semibold">AI Flashcard Tutor</span>
            </div>
            <button type="button" onClick={() => setAiOpen(false)} aria-label="Close AI Tutor">
              <X className="h-4 w-4 text-slate-400" />
            </button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            <div className="flex items-center justify-between">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setAiMode('generate')}
                  className={`rounded px-2 py-1 ${aiMode === 'generate' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
                >
                  Draft Cards
                </button>
                <button
                  type="button"
                  onClick={() => setAiMode('explain')}
                  className={`rounded px-2 py-1 ${aiMode === 'explain' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
                >
                  Explain / Mnemonic
                </button>
              </div>
              <nimi-model-pill slot-id={FLASHCARD_TUTOR_SLOT_ID}></nimi-model-pill>
            </div>

            <form onSubmit={handleRunAiTutor} className="space-y-2">
              <textarea
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                rows={4}
                placeholder={
                  aiMode === 'generate'
                    ? 'Paste study notes to convert into atomic Basic/Cloze flashcards…'
                    : 'Paste a difficult card front/back to get a concise mnemonic…'
                }
                className="w-full rounded-md border border-slate-700 bg-slate-900 p-2 text-slate-100"
              />
              <button
                type="submit"
                disabled={aiBusy || !aiInput.trim()}
                className="w-full rounded-md bg-sky-600 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
              >
                {aiBusy ? 'Working…' : aiMode === 'generate' ? 'Generate Flashcard Drafts' : 'Explain Card'}
              </button>
            </form>

            {aiExplanation ? (
              <div className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-900 p-3 text-slate-200">
                {aiExplanation}
              </div>
            ) : null}

            {aiDrafts.map((draft, idx) => (
              <div key={idx} className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-[10px] font-semibold uppercase text-sky-400">
                  {draft.notetypeName}
                </div>
                <div className="font-medium text-slate-100">{draft.front}</div>
                {draft.back ? <div className="text-slate-400">{draft.back}</div> : null}
                <button
                  type="button"
                  onClick={() => void handleSaveAiDraft(draft, idx)}
                  className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                >
                  Add to Active Deck
                </button>
              </div>
            ))}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
