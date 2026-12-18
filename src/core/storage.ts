import { normalizeFsrsConfig } from './portability';
import { createSeedWorkspace } from './seedData';
import type { AnkiWorkspaceState, Deck, Flashcard, ReviewLog } from './types';

export const ANKI_STORAGE_KEY = 'anki.nimi.workspace.v1';
export const ANKI_THEME_STORAGE_KEY = 'anki.nimi.theme.v1';

export type ThemePreference = 'auto' | 'light' | 'dark';

export function loadAnkiWorkspace(now: Date = new Date()): AnkiWorkspaceState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createSeedWorkspace(now);
  }
  try {
    const raw = window.localStorage.getItem(ANKI_STORAGE_KEY);
    if (!raw) {
      return createSeedWorkspace(now);
    }
    const parsed = JSON.parse(raw) as Partial<AnkiWorkspaceState>;
    if (!parsed || typeof parsed !== 'object') {
      return createSeedWorkspace(now);
    }
    const decks = Array.isArray(parsed.decks)
      ? (parsed.decks as Deck[])
      : [];
    const cards = Array.isArray(parsed.cards)
      ? (parsed.cards as Flashcard[])
      : [];
    const reviewLogs = Array.isArray(parsed.reviewLogs)
      ? (parsed.reviewLogs as ReviewLog[])
      : [];

    if (decks.length === 0 && cards.length === 0) {
      return createSeedWorkspace(now);
    }

    const activeDeckId =
      typeof parsed.activeDeckId === 'string' &&
      decks.some((d) => d.id === parsed.activeDeckId)
        ? parsed.activeDeckId
        : decks[0]?.id ?? null;

    return {
      decks,
      cards,
      reviewLogs,
      fsrsConfig: normalizeFsrsConfig(parsed.fsrsConfig),
      activeDeckId,
    };
  } catch {
    return createSeedWorkspace(now);
  }
}

export function saveAnkiWorkspace(state: AnkiWorkspaceState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ANKI_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in constrained environments.
  }
}

export function loadThemePreference(): ThemePreference {
  if (typeof window === 'undefined' || !window.localStorage) return 'auto';
  const raw = window.localStorage.getItem(ANKI_THEME_STORAGE_KEY);
  if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw;
  return 'auto';
}

export function saveThemePreference(pref: ThemePreference): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ANKI_THEME_STORAGE_KEY, pref);
  } catch {
    // Ignore
  }
}
