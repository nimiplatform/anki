import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from '../App';
import type { AnkiClient } from '../api/anki-client';

function makeMockClient(): AnkiClient {
  return {
    getOverview: vi.fn(async () => ({
      ok: true,
      engine: 'anki-rslib',
      fsrsVersion: '6.6.2',
      fsrsEnabled: true,
      collectionPath: 'C:/tmp/collection.anki2',
      decks: [
        {
          id: 1,
          name: 'Default',
          fullName: 'Default',
          level: 1,
          newCount: 2,
          learnCount: 0,
          reviewCount: 1,
          totalInDeck: 3,
          totalIncludingChildren: 3,
        },
      ],
      notetypes: [{ id: 1, name: 'Basic', kind: 'Normal', fields: ['Front', 'Back'] }],
      totalNotes: 3,
      totalCards: 3,
      totalRevlogs: 4,
      reviewsToday: 1,
    })),
    setFsrsEnabled: vi.fn(async (enabled) => ({ fsrsEnabled: enabled })),
    createDeck: vi.fn(async (name) => ({ id: 2, name })),
    deleteDeck: vi.fn(async () => {}),
    createNote: vi.fn(async () => ({ noteId: 10, cardsCreated: 1 })),
    deleteNote: vi.fn(async () => {}),
    listCards: vi.fn(async () => []),
    getNextStudyCard: vi.fn(async () => ({
      ok: true,
      counts: { newCount: 2, learningCount: 0, reviewCount: 1 },
      card: {
        cardId: 101,
        noteId: 10,
        deckId: 1,
        deckName: 'Default',
        fields: ['Capital of Japan?', 'Tokyo'],
        tags: ['geo'],
        questionHtml: 'Capital of Japan?',
        answerHtml: 'Capital of Japan?<hr>Tokyo',
        css: '',
        ctype: 0,
        queue: 0,
        due: 1,
        interval: 0,
        reps: 0,
        lapses: 0,
        memoryState: null,
        buttonLabels: { again: '1m', hard: '6m', good: '10m', easy: '4d' },
      },
    })),
    answerCard: vi.fn(async () => ({
      ok: true,
      card: {
        cardId: 101,
        due: 5,
        interval: 4,
        reps: 1,
        lapses: 0,
        queue: 2,
        ctype: 2,
        memoryState: { stability: 4.1, difficulty: 3.2 },
      },
      totalRevlogs: 5,
      reviewsToday: 2,
    })),
    getRevlog: vi.fn(async () => ({ ok: true, rows: [], passRatePct: 100 })),
    importApkg: vi.fn(async () => ({
      ok: true,
      importLog: { foundNotes: 1, addedNotes: 1, updatedNotes: 0, duplicateNotes: 0 },
    })),
    exportApkg: vi.fn(async () => new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
    openDataDir: vi.fn(async () => {}),
  };
}

describe('Anki rslib UI', () => {
  it('renders live rslib deck counts and completes an FSRS study rating without sign-in wall', async () => {
    const client = makeMockClient();
    render(<App client={client} />);

    await waitFor(() => {
      expect(screen.getByText('FSRS-6 Active')).toBeInTheDocument();
    });
    expect(screen.getByText('Default')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Study' })[1]!);
    await waitFor(() => {
      expect(screen.getByText('Capital of Japan?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Show Answer' }));
    fireEvent.click(screen.getByRole('button', { name: /Easy/i }));
    await waitFor(() => {
      expect(client.answerCard).toHaveBeenCalledWith(101, 4, expect.any(Number));
    });
  });
});
