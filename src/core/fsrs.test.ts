import { describe, expect, it } from 'vitest';
import {
  computeForgetStability,
  computeInitialDifficulty,
  computeInitialStability,
  computeNextDifficulty,
  computeNextIntervalDays,
  computeRecallStability,
  computeRetrievability,
  createInitialFsrsState,
  DEFAULT_FSRS_CONFIG,
  FSRS_DECAY,
  FSRS_FACTOR,
  MS_PER_DAY,
  previewSchedule,
  reviewCard,
} from './fsrs';
import type { Flashcard } from './types';

function makeTestCard(overrides: Partial<Flashcard> = {}, now: Date = new Date('2026-12-18T12:00:00Z')): Flashcard {
  return {
    id: 'card_test_1',
    noteId: 'note_test_1',
    deckId: 'deck_test',
    type: 'basic',
    front: 'What is FSRS?',
    back: 'Free Spaced Repetition Scheduler',
    tags: ['fsrs'],
    suspended: false,
    fsrs: createInitialFsrsState(now),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...overrides,
  };
}

describe('FSRS Spaced Repetition Engine', () => {
  it('computes power-law retrievability R(t, S) = (1 + F*t/S)^C with R(S, S) === 0.90', () => {
    expect(FSRS_DECAY).toBe(-0.5);
    expect(FSRS_FACTOR).toBeCloseTo(19 / 81, 10);

    // Identity: at t = S, retrievability equals exactly 0.90
    expect(computeRetrievability(10, 10)).toBeCloseTo(0.9, 6);
    expect(computeRetrievability(35, 35)).toBeCloseTo(0.9, 6);

    // At t = 0, retrievability is 1.0, and decays strictly monotonically as elapsed time grows
    const r0 = computeRetrievability(0, 10);
    const r5 = computeRetrievability(5, 10);
    const r10 = computeRetrievability(10, 10);
    const r30 = computeRetrievability(30, 10);
    expect(r0).toBe(1);
    expect(r5).toBeGreaterThan(r10);
    expect(r10).toBeGreaterThan(r30);
    expect(r30).toBeGreaterThan(0);
  });

  it('orders initial stability S0(Again) < S0(Hard) < S0(Good) < S0(Easy) and inverse difficulty D0', () => {
    const s1 = computeInitialStability(1);
    const s2 = computeInitialStability(2);
    const s3 = computeInitialStability(3);
    const s4 = computeInitialStability(4);
    expect(s1).toBeLessThan(s2);
    expect(s2).toBeLessThan(s3);
    expect(s3).toBeLessThan(s4);

    const d1 = computeInitialDifficulty(1);
    const d2 = computeInitialDifficulty(2);
    const d3 = computeInitialDifficulty(3);
    const d4 = computeInitialDifficulty(4);
    expect(d1).toBeGreaterThan(d2);
    expect(d2).toBeGreaterThan(d3);
    expect(d3).toBeGreaterThan(d4);
    expect(d1).toBeLessThanOrEqual(10);
    expect(d4).toBeGreaterThanOrEqual(1);
  });

  it('updates difficulty and recall/forget stability accurately for review cards', () => {
    const dAgain = computeNextDifficulty(5.5, 1);
    const dHard = computeNextDifficulty(5.5, 2);
    const dGood = computeNextDifficulty(5.5, 3);
    const dEasy = computeNextDifficulty(5.5, 4);
    expect(dAgain).toBeGreaterThan(dHard);
    expect(dHard).toBeGreaterThan(dGood);
    expect(dGood).toBeGreaterThan(dEasy);

    const sRecallHard = computeRecallStability(5.2, 10, 0.9, 2);
    const sRecallGood = computeRecallStability(5.2, 10, 0.9, 3);
    const sRecallEasy = computeRecallStability(5.2, 10, 0.9, 4);
    const sForget = computeForgetStability(5.2, 10, 0.9);

    expect(sForget).toBeLessThan(10);
    expect(sRecallHard).toBeGreaterThan(10);
    expect(sRecallGood).toBeGreaterThan(sRecallHard);
    expect(sRecallEasy).toBeGreaterThan(sRecallGood);
  });

  it('produces authentic live interval previews across Again, Hard, Good, Easy for new and review cards', () => {
    const now = new Date('2026-12-18T12:00:00Z');

    // New card previews
    const newCard = makeTestCard({}, now);
    const newPreview = previewSchedule(newCard, now, DEFAULT_FSRS_CONFIG);
    expect(newPreview[1].label).toBe('Again');
    expect(newPreview[1].intervalLabel).toBe('1m');
    expect(newPreview[2].label).toBe('Hard');
    expect(newPreview[2].intervalLabel).toBe('6m');
    expect(newPreview[3].label).toBe('Good');
    expect(newPreview[3].intervalLabel).toBe('10m');
    expect(newPreview[4].label).toBe('Easy');
    expect(newPreview[4].nextState).toBe('review');
    expect(newPreview[4].scheduledDays).toBeGreaterThanOrEqual(4);

    // Mature review card due after 12 days
    const reviewCardSample = makeTestCard(
      {
        fsrs: {
          state: 'review',
          stability: 12,
          difficulty: 5.0,
          elapsedDays: 12,
          scheduledDays: 12,
          reps: 4,
          lapses: 0,
          learningStep: 0,
          dueAt: now.toISOString(),
          lastReviewAt: new Date(now.getTime() - 12 * MS_PER_DAY).toISOString(),
        },
      },
      now,
    );
    const revPreview = previewSchedule(reviewCardSample, now, DEFAULT_FSRS_CONFIG);
    expect(revPreview[1].nextState).toBe('relearning');
    expect(revPreview[1].intervalLabel).toBe('10m');
    expect(revPreview[2].scheduledDays).toBeGreaterThan(12);
    expect(revPreview[3].scheduledDays).toBeGreaterThan(revPreview[2].scheduledDays);
    expect(revPreview[4].scheduledDays).toBeGreaterThan(revPreview[3].scheduledDays);
  });

  it('increments lapses on Again and shortens intervals when desired retention increases', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    const matureCard = makeTestCard(
      {
        fsrs: {
          state: 'review',
          stability: 15,
          difficulty: 5.4,
          elapsedDays: 15,
          scheduledDays: 15,
          reps: 5,
          lapses: 1,
          learningStep: 0,
          dueAt: now.toISOString(),
          lastReviewAt: new Date(now.getTime() - 15 * MS_PER_DAY).toISOString(),
        },
      },
      now,
    );

    const { card: lapsed, log } = reviewCard(matureCard, 1, now, 3200);
    expect(lapsed.fsrs.state).toBe('relearning');
    expect(lapsed.fsrs.lapses).toBe(2);
    expect(lapsed.fsrs.stability).toBeLessThan(matureCard.fsrs.stability);
    expect(log.rating).toBe(1);
    expect(log.stateBefore).toBe('review');
    expect(log.stateAfter).toBe('relearning');

    const interval85 = computeNextIntervalDays(20, 0.85);
    const interval90 = computeNextIntervalDays(20, 0.9);
    const interval95 = computeNextIntervalDays(20, 0.95);
    expect(interval85).toBeGreaterThan(interval90);
    expect(interval90).toBeGreaterThan(interval95);
  });
});
