export interface AnkiDeckNode {
  readonly id: number;
  readonly name: string;
  readonly fullName: string;
  readonly level: number;
  readonly newCount: number;
  readonly learnCount: number;
  readonly reviewCount: number;
  readonly totalInDeck: number;
  readonly totalIncludingChildren: number;
}

export interface AnkiNotetype {
  readonly id: number;
  readonly name: string;
  readonly kind: string;
  readonly fields: readonly string[];
}

export interface AnkiOverview {
  readonly ok: boolean;
  readonly engine: string;
  readonly fsrsVersion: string;
  readonly fsrsEnabled: boolean;
  readonly collectionPath: string;
  readonly decks: readonly AnkiDeckNode[];
  readonly notetypes: readonly AnkiNotetype[];
  readonly totalNotes: number;
  readonly totalCards: number;
  readonly totalRevlogs: number;
  readonly reviewsToday: number;
}

export interface AnkiMemoryState {
  readonly stability: number;
  readonly difficulty: number;
}

export interface AnkiCardSummary {
  readonly cardId: number;
  readonly noteId: number;
  readonly deckId: number;
  readonly deckName: string;
  readonly notetypeName: string;
  readonly fields: readonly string[];
  readonly tags: readonly string[];
  readonly ctype: number;
  readonly queue: number;
  readonly due: number;
  readonly interval: number;
  readonly reps: number;
  readonly lapses: number;
  readonly easeFactor: number;
  readonly memoryState: AnkiMemoryState | null;
  readonly questionHtml: string;
  readonly answerHtml: string;
}

export interface StudyCardPayload {
  readonly cardId: number;
  readonly noteId: number;
  readonly deckId: number;
  readonly deckName: string;
  readonly fields: readonly string[];
  readonly tags: readonly string[];
  readonly questionHtml: string;
  readonly answerHtml: string;
  readonly css: string;
  readonly ctype: number;
  readonly queue: number;
  readonly due: number;
  readonly interval: number;
  readonly reps: number;
  readonly lapses: number;
  readonly memoryState: AnkiMemoryState | null;
  readonly buttonLabels: {
    readonly again: string;
    readonly hard: string;
    readonly good: string;
    readonly easy: string;
  };
}

export interface StudyNextResponse {
  readonly ok: boolean;
  readonly counts: {
    readonly newCount: number;
    readonly learningCount: number;
    readonly reviewCount: number;
  };
  readonly card: StudyCardPayload | null;
}

export interface AnswerCardResponse {
  readonly ok: boolean;
  readonly card: {
    readonly cardId: number;
    readonly due: number;
    readonly interval: number;
    readonly reps: number;
    readonly lapses: number;
    readonly queue: number;
    readonly ctype: number;
    readonly memoryState: AnkiMemoryState | null;
  };
  readonly totalRevlogs: number;
  readonly reviewsToday: number;
}

export interface RevlogRow {
  readonly id: number;
  readonly cardId: number;
  readonly ease: number;
  readonly ivl: number;
  readonly lastIvl: number;
  readonly factor: number;
  readonly timeMs: number;
  readonly revType: number;
  readonly memoryState: AnkiMemoryState | null;
}

export interface RevlogResponse {
  readonly ok: boolean;
  readonly rows: readonly RevlogRow[];
  readonly passRatePct: number;
}

export interface ImportApkgResponse {
  readonly ok: boolean;
  readonly importLog: {
    readonly foundNotes: number;
    readonly addedNotes: number;
    readonly updatedNotes: number;
    readonly duplicateNotes: number;
  };
  readonly overview?: AnkiOverview;
}

export interface AnkiClient {
  getOverview(): Promise<AnkiOverview>;
  setFsrsEnabled(enabled: boolean): Promise<{ fsrsEnabled: boolean }>;
  createDeck(name: string): Promise<{ id: number; name: string }>;
  deleteDeck(deckId: number): Promise<void>;
  createNote(input: {
    deckId: number;
    notetypeName: string;
    fields: readonly string[];
    tags?: readonly string[];
  }): Promise<{ noteId: number; cardsCreated: number }>;
  deleteNote(noteId: number): Promise<void>;
  listCards(query?: string): Promise<readonly AnkiCardSummary[]>;
  getNextStudyCard(deckId?: number): Promise<StudyNextResponse>;
  answerCard(cardId: number, rating: 1 | 2 | 3 | 4, elapsedMs: number): Promise<AnswerCardResponse>;
  getRevlog(limit?: number): Promise<RevlogResponse>;
  importApkg(bytes: Uint8Array, withScheduling?: boolean): Promise<ImportApkgResponse>;
  exportApkg(options?: { deckName?: string; withScheduling?: boolean; legacy?: boolean }): Promise<Uint8Array>;
  openDataDir(): Promise<void>;
}

function readHostApiKey(): string {
  const meta = document.querySelector('meta[name="nimi-anki-host-key"]');
  return meta?.getAttribute('content')?.trim() ?? '';
}

async function hostFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const hostKey = readHostApiKey();
  if (hostKey) {
    headers.set('x-nimi-anki-host-key', hostKey);
  }
  const response = await fetch(`/api/nimi-anki${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let message = `Anki backend error (${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson?.error) message = errJson.error;
    } catch {
      // Keep status message.
    }
    throw new Error(message);
  }
  return response;
}

export function createHostAnkiClient(): AnkiClient {
  return {
    async getOverview() {
      const res = await hostFetch('/overview');
      return (await res.json()) as AnkiOverview;
    },
    async setFsrsEnabled(enabled) {
      const res = await hostFetch('/config/fsrs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      return (await res.json()) as { fsrsEnabled: boolean };
    },
    async createDeck(name) {
      const res = await hostFetch('/decks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const json = (await res.json()) as { deck: { id: number; name: string } };
      return json.deck;
    },
    async deleteDeck(deckId) {
      await hostFetch(`/decks/${deckId}`, { method: 'DELETE' });
    },
    async createNote(input) {
      const res = await hostFetch('/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return (await res.json()) as { noteId: number; cardsCreated: number };
    },
    async deleteNote(noteId) {
      await hostFetch(`/notes/${noteId}`, { method: 'DELETE' });
    },
    async listCards(query = '') {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('query', query.trim());
      const res = await hostFetch(`/cards${qs.toString() ? `?${qs.toString()}` : ''}`);
      const json = (await res.json()) as { cards: AnkiCardSummary[] };
      return json.cards;
    },
    async getNextStudyCard(deckId) {
      const qs = deckId ? `?deckId=${deckId}` : '';
      const res = await hostFetch(`/study/next${qs}`);
      return (await res.json()) as StudyNextResponse;
    },
    async answerCard(cardId, rating, elapsedMs) {
      const res = await hostFetch('/study/answer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cardId, rating, elapsedMs }),
      });
      return (await res.json()) as AnswerCardResponse;
    },
    async getRevlog(limit = 200) {
      const res = await hostFetch(`/revlog?limit=${limit}`);
      return (await res.json()) as RevlogResponse;
    },
    async importApkg(bytes, withScheduling = true) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const res = await hostFetch(`/apkg/import?withScheduling=${withScheduling ? 'true' : 'false'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: copy,
      });
      return (await res.json()) as ImportApkgResponse;
    },
    async exportApkg(options = {}) {
      const qs = new URLSearchParams();
      if (options.deckName) qs.set('deckName', options.deckName);
      qs.set('withScheduling', options.withScheduling === false ? 'false' : 'true');
      qs.set('legacy', options.legacy ? 'true' : 'false');
      const res = await hostFetch(`/apkg/export?${qs.toString()}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async openDataDir() {
      await hostFetch('/open-data-dir', { method: 'POST' });
    },
  };
}
