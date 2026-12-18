import { describe, expect, it } from 'vitest';
import { computeRetentionAnalytics } from './analytics';
import {
  createCardsFromNoteDraft,
  extractClozeIndices,
  parseClozeSegments,
  renderClozeBack,
  renderClozeFront,
} from './cloze';
import { buildDeckTree } from './deckTree';
import {
  exportCollectionAsJson,
  exportDeckAsCsv,
  exportDeckAsTsv,
  importCollectionFromJson,
  importDeckFromCsv,
  importDeckFromTsv,
} from './portability';
import { createSeedWorkspace } from './seedData';

describe('Cloze deletion rendering & Note expansion', () => {
  it('renders {{c1::answer::hint}} and multi-cloze indices authentically on front and back', () => {
    const template =
      'CN IV exits the {{c1::dorsal::surface}} brainstem and innervates {{c2::superior oblique}}.';

    expect(extractClozeIndices(template)).toEqual([1, 2]);
    expect(renderClozeFront(template, 1)).toBe(
      'CN IV exits the [surface] brainstem and innervates superior oblique.',
    );
    expect(renderClozeFront(template, 2)).toBe(
      'CN IV exits the dorsal brainstem and innervates [...].',
    );
    expect(renderClozeBack(template, 1)).toBe(
      'CN IV exits the dorsal brainstem and innervates superior oblique.',
    );

    const blankSegs = parseClozeSegments(template, 1, false);
    expect(blankSegs.some((s) => s.kind === 'blank' && s.text === '[surface]')).toBe(true);

    const revealedSegs = parseClozeSegments(template, 1, true);
    expect(revealedSegs.some((s) => s.kind === 'revealed' && s.text === 'dorsal')).toBe(true);
  });

  it('expands Basic, Reversed, and multi-Cloze notes into the right number of cards', () => {
    const basic = createCardsFromNoteDraft({
      deckId: 'deck_1',
      type: 'basic',
      front: 'Q',
      back: 'A',
      tags: ['Test Tag'],
    });
    expect(basic).toHaveLength(1);
    expect(basic[0].tags).toEqual(['test-tag']);

    const reversed = createCardsFromNoteDraft({
      deckId: 'deck_1',
      type: 'reversed',
      front: '影響',
      back: 'influence',
      tags: ['jp'],
    });
    expect(reversed).toHaveLength(2);
    expect(reversed[0].front).toBe('影響');
    expect(reversed[1].front).toBe('influence');
    expect(reversed[1].back).toBe('影響');

    const cloze = createCardsFromNoteDraft({
      deckId: 'deck_1',
      type: 'cloze',
      front: '{{c1::Alpha}} precedes {{c2::Beta::second}}.',
      back: 'Greek letters',
      tags: [],
    });
    expect(cloze).toHaveLength(2);
    expect(cloze.map((c) => c.clozeIndex)).toEqual([1, 2]);
  });
});

describe('Deck Tree, Retention Analytics & TSV/CSV/JSON Portability', () => {
  it('builds hierarchical :: deck tree with rolled-up counts and computes retention analytics', () => {
    const seed = createSeedWorkspace(new Date('2026-12-18T12:00:00Z'));
    const tree = buildDeckTree(seed.decks, seed.cards, new Date('2026-12-18T12:00:00Z'));

    expect(tree.map((n) => n.segment)).toEqual([
      'Languages',
      'Medicine',
      'Music',
      'Systems',
    ]);
    const languages = tree.find((n) => n.segment === 'Languages')!;
    expect(languages.children[0].fullName).toBe('Languages::Japanese N3');
    expect(languages.counts.totalCount).toBe(5);

    const stats = computeRetentionAnalytics(
      seed.cards,
      seed.reviewLogs,
      new Date('2026-12-18T12:00:00Z'),
    );
    expect(stats.totalCards).toBe(seed.cards.length);
    expect(stats.heatmap).toHaveLength(112);
    expect(stats.futureDue).toHaveLength(14);
    expect(stats.trueRetentionPct).toBeGreaterThan(70);
    expect(stats.trueRetentionPct).toBeLessThanOrEqual(100);
  });

  it('exports and re-imports Anki TSV, CSV, and lossless JSON decks cleanly', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    const seed = createSeedWorkspace(now);

    // TSV round-trip
    const tsv = exportDeckAsTsv(seed.decks, seed.cards, 'deck_dist_sys');
    expect(tsv).toContain('#separator:tab');
    const tsvImported = importDeckFromTsv(tsv, [], 'Fallback', now);
    expect(tsvImported.importedCardCount).toBeGreaterThanOrEqual(5);
    expect(tsvImported.decks[0].name).toBe('Systems::Distributed Consensus');

    // CSV round-trip
    const csv = exportDeckAsCsv(seed.decks, seed.cards, 'deck_jazz');
    expect(csv).toContain('Front,Back,Tags,Type,Deck,Mnemonic');
    const csvImported = importDeckFromCsv(csv, [], 'Fallback', now);
    expect(csvImported.importedCardCount).toBeGreaterThanOrEqual(4);

    // JSON lossless round-trip preserving FSRS states & reviewLogs
    const json = exportCollectionAsJson(seed, 'deck_neuro');
    const jsonImported = importCollectionFromJson(json, [], 'Fallback', now);
    expect(jsonImported.ok).toBe(true);
    if (jsonImported.ok) {
      expect(jsonImported.importedCardCount).toBe(4);
      expect(jsonImported.cards.some((c) => c.fsrs.stability > 10)).toBe(true);
      expect(jsonImported.reviewLogs.length).toBeGreaterThan(0);
    }
  });
});
