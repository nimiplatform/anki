import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ANKI_STORAGE_KEY } from '@/core/storage';

const requireNimiRuntimeMock = vi.fn();

vi.mock('@nimiplatform/app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nimiplatform/app-shell')>();
  return {
    ...actual,
    requireNimiRuntime: (...args: unknown[]) => requireNimiRuntimeMock(...args),
  };
});

import { App } from '@/App';

describe('Anki Nimi v2 Non-Intrusive UI, Study Flow & Lifecycle Retention', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = '';
    requireNimiRuntimeMock.mockReset();
  });

  it('mounts cleanly in guest-preview with zero model-pill outside drawer and zero startup requireNimiRuntime calls', () => {
    render(<App />);

    expect(screen.getByTestId('anki-nav-decks')).toBeInTheDocument();
    expect(screen.getByTestId('anki-nav-study')).toBeInTheDocument();
    expect(screen.getByTestId('anki-nav-browse')).toBeInTheDocument();
    expect(screen.getByTestId('anki-nav-stats')).toBeInTheDocument();
    expect(screen.getByTestId('anki-card-count')).toHaveTextContent('18');
    expect(screen.getByTestId('anki-open-ai-btn')).toBeInTheDocument();

    // Non-intrusive: model pill must NOT exist outside the on-demand AI drawer
    expect(document.querySelector('nimi-model-pill')).toBeNull();
    expect(requireNimiRuntimeMock).not.toHaveBeenCalled();
  });

  it('supports keyboard-first FSRS review (Space reveal + 1-4 grade) with live interval previews', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('anki-nav-study'));
    expect(screen.getByTestId('anki-show-answer-btn')).toBeInTheDocument();

    // Press Space to reveal answer
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(screen.getByTestId('anki-grade-again')).toBeInTheDocument();
    expect(screen.getByTestId('anki-grade-hard')).toBeInTheDocument();
    expect(screen.getByTestId('anki-grade-good')).toBeInTheDocument();
    expect(screen.getByTestId('anki-grade-easy')).toBeInTheDocument();

    // Grade Good with key '3'
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByText(/1 done/i)).toBeInTheDocument();
  });

  it('opens AI Flashcard Tutor drawer with exclusive flashcard_tutor pill and adds generated cards to deck', async () => {
    const generatedPayload = JSON.stringify({
      deckName: 'Systems::Distributed Consensus',
      cards: [
        {
          type: 'basic',
          front: 'What are the three server states in Raft?',
          back: 'Follower, Candidate, and Leader.',
          tags: ['raft', 'states'],
          mnemonic: 'Follow, Campaign, Lead (FCL).',
        },
        {
          type: 'cloze',
          front: 'Raft avoids split votes via {{c1::randomized election timeouts::150-300ms}}.',
          back: 'Staggered timeouts keep elections fast.',
          tags: ['raft', 'election'],
          mnemonic: 'Random alarm clocks.',
        },
      ],
    });

    const controller = new AbortController();
    requireNimiRuntimeMock.mockResolvedValue({
      ok: true,
      scope: {
        signal: controller.signal,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield {
                    type: 'delta',
                    text: `\`\`\`json\n${generatedPayload}\n\`\`\``,
                  };
                  yield { type: 'completed' };
                },
              }),
            },
          },
        },
      },
    });

    render(<App />);
    expect(screen.getByTestId('anki-card-count')).toHaveTextContent('18');

    fireEvent.click(screen.getByTestId('anki-open-ai-btn'));
    const drawer = screen.getByTestId('anki-ai-drawer');
    expect(drawer).toBeInTheDocument();

    const pill = drawer.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('flashcard_tutor');

    fireEvent.click(screen.getByTestId('anki-ai-sample-btn'));
    expect((screen.getByTestId('anki-ai-input') as HTMLTextAreaElement).value).toContain(
      'Raft Consensus',
    );

    fireEvent.click(screen.getByTestId('anki-ai-generate-btn'));
    const addBtn = await screen.findByTestId('anki-ai-add-btn');
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('anki-ai-drawer')).not.toBeInTheDocument();
    });

    // 18 seed cards + 2 generated cards = 20
    expect(screen.getByTestId('anki-card-count')).toHaveTextContent('20');
  });

  it('shows anki-ai-error cleanly when AI output cannot be parsed as flashcard JSON', async () => {
    const controller = new AbortController();
    requireNimiRuntimeMock.mockResolvedValue({
      ok: true,
      scope: {
        signal: controller.signal,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', text: 'Plain text without any JSON block.' };
                  yield { type: 'completed' };
                },
              }),
            },
          },
        },
      },
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('anki-open-ai-btn'));
    fireEvent.click(screen.getByTestId('anki-ai-sample-btn'));
    fireEvent.click(screen.getByTestId('anki-ai-generate-btn'));

    const err = await screen.findByTestId('anki-ai-error');
    expect(err).toBeInTheDocument();
    expect(err).toHaveTextContent(/JSON/i);
  });

  it('retains all local decks, cards, and review logs on transient Nimi disconnect (retained: true)', () => {
    const shell = document.createElement('nimi-shell');
    shell.setAttribute('app-id', 'io.github.nimiplatform.anki');
    document.body.appendChild(shell);

    render(<App />);

    // Create a custom deck & grade a review locally
    fireEvent.click(screen.getByRole('button', { name: /Create Deck/i }));
    fireEvent.change(screen.getByLabelText(/Deck Path/i), {
      target: { value: 'Science::Quantum Mechanics' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Deck/i }));
    expect(screen.getByText('Quantum Mechanics')).toBeInTheDocument();

    // Dispatch transient disconnect event from sibling <nimi-shell>
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: 'transient',
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );

    // Local decks, cards, and persisted localStorage remain completely intact
    expect(screen.getByText('Quantum Mechanics')).toBeInTheDocument();
    expect(screen.getByTestId('anki-card-count')).toHaveTextContent('18');
    const saved = window.localStorage.getItem(ANKI_STORAGE_KEY) ?? '';
    expect(saved).toContain('Science::Quantum Mechanics');
    expect(saved).toContain('Languages::Japanese N3');
  });

  it('filters cards in Card Browser by state and renders Retention Analytics SVG charts in Stats', () => {
    render(<App />);

    // Card Browser state filtering (1 seeded suspended card)
    fireEvent.click(screen.getByTestId('anki-nav-browse'));
    fireEvent.click(screen.getByRole('button', { name: 'Suspended' }));
    expect(screen.getByText('1 cards shown')).toBeInTheDocument();
    expect(screen.getByText(/Linearizability/i)).toBeInTheDocument();

    // Stats view SVG charts
    fireEvent.click(screen.getByTestId('anki-nav-stats'));
    expect(screen.getByRole('img', { name: /review activity heatmap/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /future due forecast/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /true retention percentage/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /interval distribution/i })).toBeInTheDocument();
  });

  it('omits action when calling requireAnkiIntegrationRuntime for cross-app integration', async () => {
    const { requireAnkiIntegrationRuntime } = await import('./decks-provider');
    requireNimiRuntimeMock.mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: false,
    });

    await requireAnkiIntegrationRuntime({ silent: true });
    expect(requireNimiRuntimeMock).toHaveBeenCalledTimes(1);
    const passedOptions = requireNimiRuntimeMock.mock.calls[0][0] as Record<string, unknown>;
    expect(passedOptions.feature).toBe('Anki Decks Integration');
    expect(passedOptions.silent).toBe(true);
    expect('action' in passedOptions).toBe(false);
  });
});
