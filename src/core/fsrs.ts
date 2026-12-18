import type {
  CardState,
  Flashcard,
  FsrsCardState,
  FsrsConfig,
  FsrsRating,
  ReviewLog,
  ScheduleOptionPreview,
} from './types';

/**
 * Authentic FSRS-4.5 / FSRS-5 power forgetting curve constants:
 * R(t, S) = (1 + F * t / S) ^ C
 * With C = -0.5 and F = 19/81, R(S, S) = (1 + 19/81)^(-0.5) = 0.90 exactly.
 */
export const FSRS_DECAY = -0.5;
export const FSRS_FACTOR = 19 / 81;
export const MS_PER_MINUTE = 60_000;
export const MS_PER_DAY = 86_400_000;

/**
 * Default 19-parameter FSRS-5 weight vector (w[0..18]).
 */
export const DEFAULT_FSRS_WEIGHTS: readonly number[] = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, // w0..w3: initial stability S0(1..4)
  7.1949, 0.5345, // w4..w5: initial difficulty D0
  1.4604, 0.0046, // w6..w7: difficulty delta & mean reversion
  1.54575, 0.1192, 1.01925, // w8..w10: recall stability growth
  1.9395, 0.11, 0.29605, 2.2698, // w11..w14: forget stability
  0.2315, 2.9898, // w15..w16: hard penalty, easy bonus
  0.51655, 0.6621, // w17..w18: same-day / short-term stability
]);

export const DEFAULT_FSRS_CONFIG: FsrsConfig = Object.freeze({
  desiredRetention: 0.9,
  maxIntervalDays: 36500,
  weights: DEFAULT_FSRS_WEIGHTS,
  learningStepsMinutes: Object.freeze([1, 10]),
  relearningStepsMinutes: Object.freeze([10]),
});

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * FSRS power-law retrievability:
 * R(t, S) = (1 + F * t / S) ^ C
 */
export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (!Number.isFinite(stability) || stability <= 0) return 1;
  if (!Number.isFinite(elapsedDays) || elapsedDays <= 0) return 1;
  const r = Math.pow(1 + (FSRS_FACTOR * elapsedDays) / stability, FSRS_DECAY);
  return clamp(r, 0, 1);
}

/**
 * Inverse of R(t, S) = desiredRetention:
 * I(S, R_d) = (S / F) * (R_d^(1/C) - 1)
 */
export function computeNextIntervalDays(
  stability: number,
  desiredRetention: number = DEFAULT_FSRS_CONFIG.desiredRetention,
  maxIntervalDays: number = DEFAULT_FSRS_CONFIG.maxIntervalDays,
): number {
  const safeRetention = clamp(desiredRetention, 0.7, 0.98);
  const safeStability = Math.max(0.1, stability);
  const rawDays =
    (safeStability / FSRS_FACTOR) * (Math.pow(safeRetention, 1 / FSRS_DECAY) - 1);
  return clamp(Math.round(rawDays), 1, maxIntervalDays);
}

/**
 * Initial stability S0(G) = w[G - 1]
 */
export function computeInitialStability(
  rating: FsrsRating,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  return Math.max(0.1, weights[rating - 1] ?? DEFAULT_FSRS_WEIGHTS[rating - 1]);
}

/**
 * Initial difficulty D0(G) = clamp(w[4] - exp(w[5] * (G - 1)) + 1, 1, 10)
 */
export function computeInitialDifficulty(
  rating: FsrsRating,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  const w4 = weights[4] ?? DEFAULT_FSRS_WEIGHTS[4];
  const w5 = weights[5] ?? DEFAULT_FSRS_WEIGHTS[5];
  const d0 = w4 - Math.exp(w5 * (rating - 1)) + 1;
  return clamp(d0, 1, 10);
}

/**
 * Linear damping + mean reversion difficulty update toward D0(4) (FSRS-5).
 */
export function computeNextDifficulty(
  currentDifficulty: number,
  rating: FsrsRating,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  const w6 = weights[6] ?? DEFAULT_FSRS_WEIGHTS[6];
  const w7 = weights[7] ?? DEFAULT_FSRS_WEIGHTS[7];
  const d0Easy = computeInitialDifficulty(4, weights);
  const deltaD = -w6 * (rating - 3);
  const dampedNext = currentDifficulty + deltaD * ((10 - currentDifficulty) / 9);
  const meanReverted = w7 * d0Easy + (1 - w7) * dampedNext;
  return clamp(meanReverted, 1, 10);
}

/**
 * Recall stability S'_r(D, S, R, G) for ratings Hard (2), Good (3), Easy (4).
 */
export function computeRecallStability(
  difficulty: number,
  stability: number,
  retrievability: number,
  rating: 2 | 3 | 4,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  const w8 = weights[8] ?? DEFAULT_FSRS_WEIGHTS[8];
  const w9 = weights[9] ?? DEFAULT_FSRS_WEIGHTS[9];
  const w10 = weights[10] ?? DEFAULT_FSRS_WEIGHTS[10];
  const w15 = weights[15] ?? DEFAULT_FSRS_WEIGHTS[15];
  const w16 = weights[16] ?? DEFAULT_FSRS_WEIGHTS[16];

  const hardPenalty = rating === 2 ? w15 : 1;
  const easyBonus = rating === 4 ? w16 : 1;
  const safeS = Math.max(0.1, stability);
  const safeR = clamp(retrievability, 0.01, 0.999);

  const growth =
    Math.exp(w8) *
    (11 - difficulty) *
    Math.pow(safeS, -w9) *
    (Math.exp(w10 * (1 - safeR)) - 1) *
    hardPenalty *
    easyBonus;

  return Math.max(0.1, safeS * (1 + growth));
}

/**
 * Post-lapse (forget) stability S'_f(D, S, R) when rating is Again (1).
 */
export function computeForgetStability(
  difficulty: number,
  stability: number,
  retrievability: number,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  const w11 = weights[11] ?? DEFAULT_FSRS_WEIGHTS[11];
  const w12 = weights[12] ?? DEFAULT_FSRS_WEIGHTS[12];
  const w13 = weights[13] ?? DEFAULT_FSRS_WEIGHTS[13];
  const w14 = weights[14] ?? DEFAULT_FSRS_WEIGHTS[14];

  const safeS = Math.max(0.1, stability);
  const safeR = clamp(retrievability, 0.01, 0.999);

  const nextS =
    w11 *
    Math.pow(difficulty, -w12) *
    (Math.pow(safeS + 1, w13) - 1) *
    Math.exp(w14 * (1 - safeR));

  return clamp(nextS, 0.1, safeS);
}

/**
 * Short-term stability adjustment for same-day learning/relearning reviews (FSRS-5).
 */
export function computeShortTermStability(
  stability: number,
  rating: FsrsRating,
  weights: readonly number[] = DEFAULT_FSRS_WEIGHTS,
): number {
  const w17 = weights[17] ?? DEFAULT_FSRS_WEIGHTS[17];
  const w18 = weights[18] ?? DEFAULT_FSRS_WEIGHTS[18];
  const safeS = Math.max(0.1, stability);
  return Math.max(0.1, safeS * Math.exp(w17 * (rating - 3 + w18)));
}

export function createInitialFsrsState(now: Date = new Date()): FsrsCardState {
  return {
    state: 'new',
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    learningStep: 0,
    dueAt: now.toISOString(),
    lastReviewAt: null,
  };
}

export function formatIntervalLabel(days: number, minutesOverride?: number): string {
  if (minutesOverride !== undefined) {
    if (minutesOverride < 60) {
      return `${Math.max(1, Math.round(minutesOverride))}m`;
    }
    const hrs = minutesOverride / 60;
    if (hrs < 24) {
      return `${Number(hrs.toFixed(1))}h`;
    }
  }
  const safeDays = Math.max(1, Math.round(days));
  if (safeDays < 30) return `${safeDays}d`;
  if (safeDays < 365) {
    const months = safeDays / 30;
    return `${months >= 10 ? Math.round(months) : Number(months.toFixed(1))}mo`;
  }
  const years = safeDays / 365;
  return `${years >= 10 ? Math.round(years) : Number(years.toFixed(1))}y`;
}

export function getCardElapsedDays(fsrs: FsrsCardState, now: Date): number {
  if (!fsrs.lastReviewAt) return 0;
  const diffMs = now.getTime() - new Date(fsrs.lastReviewAt).getTime();
  return Math.max(0, diffMs / MS_PER_DAY);
}

export function getCardCurrentRetrievability(fsrs: FsrsCardState, now: Date): number {
  if (fsrs.state === 'new' || fsrs.stability <= 0) return 1;
  const elapsed = getCardElapsedDays(fsrs, now);
  return computeRetrievability(elapsed, fsrs.stability);
}

const RATING_META: Readonly<
  Record<FsrsRating, { readonly label: 'Again' | 'Hard' | 'Good' | 'Easy'; readonly shortcut: '1' | '2' | '3' | '4' }>
> = {
  1: { label: 'Again', shortcut: '1' },
  2: { label: 'Hard', shortcut: '2' },
  3: { label: 'Good', shortcut: '3' },
  4: { label: 'Easy', shortcut: '4' },
};

function computeNextFsrsTransition(
  current: FsrsCardState,
  rating: FsrsRating,
  now: Date,
  config: FsrsConfig = DEFAULT_FSRS_CONFIG,
): {
  readonly nextFsrs: FsrsCardState;
  readonly retrievability: number;
  readonly intervalLabel: string;
} {
  const weights = config.weights.length >= 19 ? config.weights : DEFAULT_FSRS_WEIGHTS;
  const elapsedDays = getCardElapsedDays(current, now);
  const nowMs = now.getTime();
  const learningSteps =
    config.learningStepsMinutes.length > 0 ? config.learningStepsMinutes : [1, 10];
  const relearningSteps =
    config.relearningStepsMinutes.length > 0 ? config.relearningStepsMinutes : [10];

  // Brand-new card: compute initial S0 and D0 from FSRS weights
  if (current.state === 'new') {
    const stability = computeInitialStability(rating, weights);
    const difficulty = computeInitialDifficulty(rating, weights);
    const retrievability = 1;

    if (rating === 1) {
      const mins = learningSteps[0] ?? 1;
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(0, mins),
        nextFsrs: {
          state: 'learning',
          stability: round4(stability),
          difficulty: round4(difficulty),
          elapsedDays: 0,
          scheduledDays: 0,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: 0,
          dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    if (rating === 2) {
      const mins =
        learningSteps.length >= 2
          ? Math.round((learningSteps[0] + learningSteps[1]) / 2)
          : Math.round((learningSteps[0] ?? 1) * 1.5);
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(0, mins),
        nextFsrs: {
          state: 'learning',
          stability: round4(stability),
          difficulty: round4(difficulty),
          elapsedDays: 0,
          scheduledDays: 0,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: 0,
          dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    if (rating === 3) {
      if (learningSteps.length >= 2) {
        const mins = learningSteps[1];
        return {
          retrievability,
          intervalLabel: formatIntervalLabel(0, mins),
          nextFsrs: {
            state: 'learning',
            stability: round4(stability),
            difficulty: round4(difficulty),
            elapsedDays: 0,
            scheduledDays: 0,
            reps: current.reps + 1,
            lapses: current.lapses,
            learningStep: 1,
            dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
            lastReviewAt: now.toISOString(),
          },
        };
      }
      const goodDays = computeNextIntervalDays(
        stability,
        config.desiredRetention,
        config.maxIntervalDays,
      );
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(goodDays),
        nextFsrs: {
          state: 'review',
          stability: round4(stability),
          difficulty: round4(difficulty),
          elapsedDays: 0,
          scheduledDays: goodDays,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: 0,
          dueAt: new Date(nowMs + goodDays * MS_PER_DAY).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    // Easy (4) graduates immediately using FSRS initial stability S0(4)
    const easyDays = Math.max(
      computeNextIntervalDays(
        stability,
        config.desiredRetention,
        config.maxIntervalDays,
      ),
      computeNextIntervalDays(
        computeInitialStability(3, weights),
        config.desiredRetention,
        config.maxIntervalDays,
      ) + 1,
    );
    return {
      retrievability,
      intervalLabel: formatIntervalLabel(easyDays),
      nextFsrs: {
        state: 'review',
        stability: round4(stability),
        difficulty: round4(difficulty),
        elapsedDays: 0,
        scheduledDays: easyDays,
        reps: current.reps + 1,
        lapses: current.lapses,
        learningStep: 0,
        dueAt: new Date(nowMs + easyDays * MS_PER_DAY).toISOString(),
        lastReviewAt: now.toISOString(),
      },
    };
  }

  // Learning or Relearning card
  if (current.state === 'learning' || current.state === 'relearning') {
    const steps = current.state === 'learning' ? learningSteps : relearningSteps;
    const baseS = current.stability > 0 ? current.stability : computeInitialStability(rating, weights);
    const baseD = current.difficulty > 0 ? current.difficulty : computeInitialDifficulty(rating, weights);
    const retrievability = computeRetrievability(elapsedDays, baseS);
    const nextS =
      elapsedDays < 1
        ? computeShortTermStability(baseS, rating, weights)
        : rating === 1
          ? computeForgetStability(baseD, baseS, retrievability, weights)
          : computeRecallStability(baseD, baseS, retrievability, rating, weights);
    const nextD = computeNextDifficulty(baseD, rating, weights);

    if (rating === 1) {
      const mins = steps[0] ?? 1;
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(0, mins),
        nextFsrs: {
          state: current.state,
          stability: round4(nextS),
          difficulty: round4(nextD),
          elapsedDays: round4(elapsedDays),
          scheduledDays: 0,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: 0,
          dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    if (rating === 2) {
      const currentStepMins = steps[Math.min(current.learningStep, steps.length - 1)] ?? 10;
      const mins = Math.max(5, Math.round(currentStepMins * 1.5));
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(0, mins),
        nextFsrs: {
          state: current.state,
          stability: round4(nextS),
          difficulty: round4(nextD),
          elapsedDays: round4(elapsedDays),
          scheduledDays: 0,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: current.learningStep,
          dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    const nextStep = current.learningStep + 1;
    if (rating === 3 && nextStep < steps.length) {
      const mins = steps[nextStep];
      return {
        retrievability,
        intervalLabel: formatIntervalLabel(0, mins),
        nextFsrs: {
          state: current.state,
          stability: round4(nextS),
          difficulty: round4(nextD),
          elapsedDays: round4(elapsedDays),
          scheduledDays: 0,
          reps: current.reps + 1,
          lapses: current.lapses,
          learningStep: nextStep,
          dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
          lastReviewAt: now.toISOString(),
        },
      };
    }

    // Graduate to Review (Good on final step or Easy)
    const baseGoodDays = computeNextIntervalDays(
      computeShortTermStability(baseS, 3, weights),
      config.desiredRetention,
      config.maxIntervalDays,
    );
    const computedDays = computeNextIntervalDays(
      nextS,
      config.desiredRetention,
      config.maxIntervalDays,
    );
    const scheduledDays =
      rating === 4 ? Math.max(computedDays, baseGoodDays + 1) : computedDays;

    return {
      retrievability,
      intervalLabel: formatIntervalLabel(scheduledDays),
      nextFsrs: {
        state: 'review',
        stability: round4(nextS),
        difficulty: round4(nextD),
        elapsedDays: round4(elapsedDays),
        scheduledDays,
        reps: current.reps + 1,
        lapses: current.lapses,
        learningStep: 0,
        dueAt: new Date(nowMs + scheduledDays * MS_PER_DAY).toISOString(),
        lastReviewAt: now.toISOString(),
      },
    };
  }

  // Review state: full FSRS memory update across Again / Hard / Good / Easy
  const effectiveElapsed = Math.max(elapsedDays, current.scheduledDays > 0 ? 0.5 : 0);
  const retrievability = computeRetrievability(effectiveElapsed, current.stability);

  // Precompute reference intervals so Hard <= Good < Easy ordering is guaranteed
  const hardS = computeRecallStability(
    computeNextDifficulty(current.difficulty, 2, weights),
    current.stability,
    retrievability,
    2,
    weights,
  );
  const goodS = computeRecallStability(
    computeNextDifficulty(current.difficulty, 3, weights),
    current.stability,
    retrievability,
    3,
    weights,
  );
  const easyS = computeRecallStability(
    computeNextDifficulty(current.difficulty, 4, weights),
    current.stability,
    retrievability,
    4,
    weights,
  );

  let hardDays = computeNextIntervalDays(hardS, config.desiredRetention, config.maxIntervalDays);
  let goodDays = computeNextIntervalDays(goodS, config.desiredRetention, config.maxIntervalDays);
  let easyDays = computeNextIntervalDays(easyS, config.desiredRetention, config.maxIntervalDays);

  hardDays = Math.min(hardDays, goodDays);
  goodDays = Math.max(goodDays, hardDays + 1);
  easyDays = Math.max(easyDays, goodDays + 1);

  if (rating === 1) {
    const nextD = computeNextDifficulty(current.difficulty, 1, weights);
    const forgetS = computeForgetStability(
      current.difficulty,
      current.stability,
      retrievability,
      weights,
    );
    const mins = relearningSteps[0] ?? 10;
    return {
      retrievability,
      intervalLabel: formatIntervalLabel(0, mins),
      nextFsrs: {
        state: 'relearning',
        stability: round4(forgetS),
        difficulty: round4(nextD),
        elapsedDays: round4(elapsedDays),
        scheduledDays: 0,
        reps: current.reps + 1,
        lapses: current.lapses + 1,
        learningStep: 0,
        dueAt: new Date(nowMs + mins * MS_PER_MINUTE).toISOString(),
        lastReviewAt: now.toISOString(),
      },
    };
  }

  const nextD = computeNextDifficulty(current.difficulty, rating, weights);
  const nextS = rating === 2 ? hardS : rating === 3 ? goodS : easyS;
  const scheduledDays = rating === 2 ? hardDays : rating === 3 ? goodDays : easyDays;

  return {
    retrievability,
    intervalLabel: formatIntervalLabel(scheduledDays),
    nextFsrs: {
      state: 'review',
      stability: round4(nextS),
      difficulty: round4(nextD),
      elapsedDays: round4(elapsedDays),
      scheduledDays,
      reps: current.reps + 1,
      lapses: current.lapses,
      learningStep: 0,
      dueAt: new Date(nowMs + scheduledDays * MS_PER_DAY).toISOString(),
      lastReviewAt: now.toISOString(),
    },
  };
}

/**
 * Computes live interval previews for all 4 Anki buttons (1 Again, 2 Hard, 3 Good, 4 Easy).
 */
export function previewSchedule(
  card: Flashcard,
  now: Date = new Date(),
  config: FsrsConfig = DEFAULT_FSRS_CONFIG,
): Readonly<Record<FsrsRating, ScheduleOptionPreview>> {
  const ratings: readonly FsrsRating[] = [1, 2, 3, 4];
  const previews = {} as Record<FsrsRating, ScheduleOptionPreview>;

  for (const rating of ratings) {
    const transition = computeNextFsrsTransition(card.fsrs, rating, now, config);
    const meta = RATING_META[rating];
    previews[rating] = {
      rating,
      label: meta.label,
      shortcut: meta.shortcut,
      intervalLabel: transition.intervalLabel,
      nextState: transition.nextFsrs.state,
      nextDueAt: transition.nextFsrs.dueAt,
      scheduledDays: transition.nextFsrs.scheduledDays,
      stability: transition.nextFsrs.stability,
      difficulty: transition.nextFsrs.difficulty,
      retrievability: round4(transition.retrievability),
    };
  }

  return previews;
}

/**
 * Applies an FSRS review grade to a card and produces both the updated card and a ReviewLog.
 */
export function reviewCard(
  card: Flashcard,
  rating: FsrsRating,
  now: Date = new Date(),
  reviewDurationMs: number = 4500,
  config: FsrsConfig = DEFAULT_FSRS_CONFIG,
): { readonly card: Flashcard; readonly log: ReviewLog } {
  const transition = computeNextFsrsTransition(card.fsrs, rating, now, config);
  const updatedCard: Flashcard = {
    ...card,
    fsrs: transition.nextFsrs,
    updatedAt: now.toISOString(),
  };

  const log: ReviewLog = {
    id: `rev_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
    cardId: card.id,
    deckId: card.deckId,
    rating,
    stateBefore: card.fsrs.state,
    stateAfter: transition.nextFsrs.state,
    stabilityBefore: card.fsrs.stability,
    stabilityAfter: transition.nextFsrs.stability,
    difficultyAfter: transition.nextFsrs.difficulty,
    retrievability: round4(transition.retrievability),
    scheduledDays: transition.nextFsrs.scheduledDays,
    elapsedDays: round4(getCardElapsedDays(card.fsrs, now)),
    reviewDurationMs: Math.max(200, Math.min(300_000, Math.round(reviewDurationMs))),
    reviewedAt: now.toISOString(),
  };

  return { card: updatedCard, log };
}

export function isCardDue(card: Flashcard, now: Date = new Date()): boolean {
  if (card.suspended) return false;
  if (card.fsrs.state === 'new') return true;
  return new Date(card.fsrs.dueAt).getTime() <= now.getTime();
}

export function isLeechCard(card: Flashcard): boolean {
  return card.fsrs.lapses >= 3 || card.fsrs.difficulty >= 8.0;
}

export function getDisplayCardState(card: Flashcard): 'suspended' | CardState {
  if (card.suspended) return 'suspended';
  return card.fsrs.state;
}
