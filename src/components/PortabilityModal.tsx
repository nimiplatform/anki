import { useState } from 'react';
import { Check, Copy, Download, Upload, X } from 'lucide-react';
import {
  exportCollectionAsJson,
  exportDeckAsCsv,
  exportDeckAsTsv,
  importCollectionFromJson,
  importDeckFromCsv,
  importDeckFromTsv,
  type ImportedCollectionPayload,
} from '@/core/portability';
import type { AnkiWorkspaceState } from '@/core/types';

export interface PortabilityModalProps {
  readonly workspace: AnkiWorkspaceState;
  readonly onImportMerged: (payload: ImportedCollectionPayload) => void;
  readonly onClose: () => void;
}

type FormatKind = 'tsv' | 'csv' | 'json';

export function PortabilityModal({
  workspace,
  onImportMerged,
  onClose,
}: PortabilityModalProps) {
  const [mode, setMode] = useState<'export' | 'import'>('export');
  const [format, setFormat] = useState<FormatKind>('tsv');
  const [deckScopeId, setDeckScopeId] = useState<string>('all');
  const [importText, setImportText] = useState('');
  const [importDeckName, setImportDeckName] = useState('Imported::Study Deck');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const exportOutput = (() => {
    const filterId = deckScopeId === 'all' ? null : deckScopeId;
    if (format === 'tsv') return exportDeckAsTsv(workspace.decks, workspace.cards, filterId);
    if (format === 'csv') return exportDeckAsCsv(workspace.decks, workspace.cards, filterId);
    return exportCollectionAsJson(workspace, filterId);
  })();

  const handleDownload = () => {
    const mime =
      format === 'json'
        ? 'application/json'
        : format === 'csv'
          ? 'text/csv'
          : 'text/tab-separated-values';
    const blob = new Blob([exportOutput], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `anki-deck-export.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportOutput);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked in non-secure context
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) setFormat('json');
    else if (lower.endsWith('.csv')) setFormat('csv');
    else setFormat('tsv');

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
        setErrorMsg(null);
      }
    };
    reader.readAsText(file);
  };

  const handleImportSubmit = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmed = importText.trim();
    if (!trimmed) {
      setErrorMsg('Paste Anki TSV, CSV, or JSON contents (or pick a file) first.');
      return;
    }

    if (format === 'json') {
      const result = importCollectionFromJson(
        trimmed,
        workspace.decks,
        importDeckName,
      );
      if (!result.ok) {
        setErrorMsg(result.error);
        return;
      }
      onImportMerged(result);
      setStatusMsg(
        `Imported ${result.importedCardCount} cards (${result.importedDeckCount} new decks).`,
      );
      setImportText('');
      return;
    }

    const result =
      format === 'csv'
        ? importDeckFromCsv(trimmed, workspace.decks, importDeckName)
        : importDeckFromTsv(trimmed, workspace.decks, importDeckName);

    if (result.importedCardCount === 0) {
      setErrorMsg('No valid card rows were found. Check column separators and try again.');
      return;
    }
    onImportMerged(result);
    setStatusMsg(
      `Imported ${result.importedCardCount} cards (${result.importedDeckCount} new decks).`,
    );
    setImportText('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Import and export Anki decks"
    >
      <div className="anki-surface w-full max-w-2xl overflow-hidden rounded-2xl">
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <div>
            <h2 className="text-base font-bold">Deck Portability (TSV / CSV / JSON)</h2>
            <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              Anki-compatible tab-separated exports, spreadsheet CSV, or lossless FSRS JSON backups.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import export modal"
            className="rounded-lg p-1.5 transition hover:bg-slate-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Mode & Format Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg p-0.5 anki-subtle">
              {(['export', 'import'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setErrorMsg(null);
                    setStatusMsg(null);
                  }}
                  className="rounded-md px-3.5 py-1.5 text-xs font-semibold capitalize transition"
                  style={{
                    backgroundColor: mode === m ? 'var(--anki-surface)' : 'transparent',
                    color: mode === m ? 'var(--anki-text)' : 'var(--anki-text-soft)',
                  }}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {(['tsv', 'csv', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className="rounded-lg border px-2.5 py-1 text-xs font-semibold uppercase transition"
                  style={{
                    borderColor:
                      format === fmt ? 'var(--anki-accent)' : 'var(--anki-border-strong)',
                    backgroundColor:
                      format === fmt ? 'var(--anki-accent-soft)' : 'transparent',
                    color:
                      format === fmt ? 'var(--anki-accent-ink)' : 'var(--anki-text-muted)',
                  }}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {mode === 'export' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  aria-label="Export deck scope"
                  value={deckScopeId}
                  onChange={(e) => setDeckScopeId(e.target.value)}
                  className="anki-input px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">Entire Collection ({workspace.cards.length} cards)</option>
                  {workspace.decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                    style={{ borderColor: 'var(--anki-border-strong)' }}
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .{format}</span>
                  </button>
                </div>
              </div>

              <textarea
                readOnly
                rows={10}
                value={exportOutput}
                aria-label="Export preview"
                className="anki-input w-full px-3 py-2 font-mono text-xs"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[180px] flex-1">
                  <label className="mb-1 block text-xs font-medium" htmlFor="import-deck-name">
                    Fallback Deck Name
                  </label>
                  <input
                    id="import-deck-name"
                    type="text"
                    value={importDeckName}
                    onChange={(e) => setImportDeckName(e.target.value)}
                    className="anki-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" htmlFor="import-file-input">
                    Load File
                  </label>
                  <input
                    id="import-file-input"
                    type="file"
                    accept=".tsv,.txt,.csv,.json"
                    onChange={handleFileUpload}
                    className="text-xs"
                  />
                </div>
              </div>

              <textarea
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={
                  format === 'tsv'
                    ? 'Front\tBack\tTags\nCapital of Japan\tTokyo\tgeography\nIn Raft, {{c1::terms}} act as logical clocks.\tHigher term reverts leader to follower.\traft'
                    : format === 'csv'
                      ? 'Front,Back,Tags\n"What is FSRS?","Free Spaced Repetition Scheduler","spaced-repetition"'
                      : '{"deckName":"Systems::New","cards":[{"type":"basic","front":"...","back":"..."}]}'
                }
                aria-label="Import deck content"
                className="anki-input w-full px-3 py-2 font-mono text-xs"
              />

              {errorMsg && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              {statusMsg && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-300">
                  {statusMsg}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border px-4 py-1.5 text-xs font-semibold"
                  style={{ borderColor: 'var(--anki-border-strong)' }}
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleImportSubmit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import Cards</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
