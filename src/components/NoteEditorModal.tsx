import { useRef, useState } from 'react';
import { Braces, Plus, X } from 'lucide-react';
import { extractClozeIndices, normalizeTags } from '@/core/cloze';
import type { CardType, Deck, NoteDraftInput } from '@/core/types';
import { ClozeRenderer } from './ClozeRenderer';

export interface NoteEditorModalProps {
  readonly decks: readonly Deck[];
  readonly defaultDeckId: string;
  readonly onAddNote: (draft: NoteDraftInput) => void;
  readonly onClose: () => void;
}

export function NoteEditorModal({
  decks,
  defaultDeckId,
  onAddNote,
  onClose,
}: NoteEditorModalProps) {
  const [deckId, setDeckId] = useState(defaultDeckId || decks[0]?.id || '');
  const [type, setType] = useState<CardType>('basic');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [mnemonic, setMnemonic] = useState('');
  const frontRef = useRef<HTMLTextAreaElement | null>(null);

  const clozeIndices = type === 'cloze' ? extractClozeIndices(front) : [];
  const willCreateCount =
    type === 'reversed' ? 2 : type === 'cloze' ? Math.max(1, clozeIndices.length) : 1;

  const handleWrapCloze = () => {
    const el = frontRef.current;
    const nextIdx = clozeIndices.length > 0 ? Math.max(...clozeIndices) + 1 : 1;
    if (!el) {
      setFront((prev) => `${prev} {{c${nextIdx}::answer::hint}}`.trim());
      setType('cloze');
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = front.slice(start, end) || 'answer';
    setFront(`${front.slice(0, start)}{{c${nextIdx}::${selected}}}${front.slice(end)}`);
    setType('cloze');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !deckId) return;
    onAddNote({
      deckId,
      type,
      front: front.trim(),
      back: back.trim(),
      tags: normalizeTags(tagsText),
      mnemonic: mnemonic.trim() || undefined,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Add new flashcard note"
    >
      <div className="anki-surface w-full max-w-xl overflow-hidden rounded-2xl">
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--anki-border)' }}
        >
          <div>
            <h2 className="text-base font-bold">Add Note</h2>
            <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              Will create {willCreateCount} {willCreateCount === 1 ? 'card' : 'cards'} scheduled by FSRS
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add note modal"
            className="rounded-lg p-1.5 transition hover:bg-slate-500/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="add-note-deck">
                Deck
              </label>
              <select
                id="add-note-deck"
                value={deckId}
                onChange={(e) => setDeckId(e.target.value)}
                className="anki-input w-full px-3 py-2 text-sm"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="add-note-type">
                Note Type
              </label>
              <select
                id="add-note-type"
                value={type}
                onChange={(e) => setType(e.target.value as CardType)}
                className="anki-input w-full px-3 py-2 text-sm"
              >
                <option value="basic">Basic (Front → Back)</option>
                <option value="reversed">Reversed (Forward + Reverse)</option>
                <option value="cloze">Cloze Deletion ({'{{c1::...}}'})</option>
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-semibold" htmlFor="add-note-front">
                {type === 'cloze' ? 'Cloze Text' : 'Front'}
              </label>
              <button
                type="button"
                onClick={handleWrapCloze}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
              >
                <Braces className="h-3.5 w-3.5" />
                <span>Insert {'{{c1::...}}'}</span>
              </button>
            </div>
            <textarea
              ref={frontRef}
              id="add-note-front"
              rows={3}
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder={
                type === 'cloze'
                  ? 'The {{c1::hippocampus::brain structure}} consolidates short-term into long-term memory.'
                  : 'Enter your question or prompt...'
              }
              className="anki-input w-full px-3 py-2 text-sm"
              required
            />
          </div>

          {type === 'cloze' && front.trim() && (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-xs anki-subtle"
              style={{ borderColor: 'var(--anki-border)' }}
            >
              <div className="mb-1 font-semibold uppercase tracking-wider opacity-60">
                Live Cloze Preview (c{clozeIndices[0] ?? 1})
              </div>
              <ClozeRenderer
                text={front}
                type="cloze"
                clozeIndex={clozeIndices[0] ?? 1}
                revealed={false}
                className="text-sm"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold" htmlFor="add-note-back">
              {type === 'cloze' ? 'Extra Context (shown on answer)' : 'Back'}
            </label>
            <textarea
              id="add-note-back"
              rows={3}
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder={
                type === 'cloze'
                  ? 'Optional supporting notes or examples...'
                  : 'Enter the answer...'
              }
              className="anki-input w-full px-3 py-2 text-sm"
              required={type !== 'cloze'}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="add-note-tags">
                Tags
              </label>
              <input
                id="add-note-tags"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="neuroanatomy chapter-4"
                className="anki-input w-full px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold" htmlFor="add-note-mnemonic">
                Mnemonic (optional)
              </label>
              <input
                id="add-note-mnemonic"
                type="text"
                value={mnemonic}
                onChange={(e) => setMnemonic(e.target.value)}
                placeholder="Quick memory hook"
                className="anki-input w-full px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-4 py-2 text-xs font-semibold"
              style={{ borderColor: 'var(--anki-border-strong)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add to Deck</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
