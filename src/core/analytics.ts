import { getCardCurrentRetrievability, MS_PER_DAY, round2 } from './fsrs';
import type { Flashcard, FsrsRating, ReviewLog } from './types';

export interface HeatmapCell {
  readonly dateKey: string;
  readonly count: number;
  readonly level: 0 | 1 | 2 | 3 | 4;
  readonly weekIndex: number;
  readonly dayOfWeek: number;
}

export interface FutureDueBucket {
  readonly dayOffset: number;
  readonly label: string;
  readonly reviewCount: number;
  readonly learningCount: number;
  readonly total: number;
}

export interface IntervalBucket {
  readonly label: string;
  readonly count: number;
}

export interface RetentionAnalytics {
  readonly totalCards: number;
  readonly matureCards: number;
  readonly youngCards: number;
  readonly learningCards: number;
  readonly newCards: number;
  readonly suspendedCards: number;
  readonly totalReviews: number;
  readonly reviewsToday: number;
  readonly trueRetentionPct: number;
  readonly currentStreakDays: number;
  readonly longestStreakDays: number;
  readonly avgStabilityDays: number;
  readonly avgDifficulty: number;
  readonly avgRetrievabilityPct: number;
  readonly ratingCounts: Readonly<Record<FsrsRating, number>>;
  readonly heatmap: readonly HeatmapCell[];
  readonly futureDue: readonly FutureDueBucket[];
  readonly intervalDistribution: readonly IntervalBucket[];
}

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Computes full Anki FSRS retention analytics:
 * - 16-week Review Heatmap
 * - 14-day Future Due Forecast
 * - True Retention % on review cards (Hard/Good/Easy vs Again)
 * - Interval Distribution & Stability/Difficulty/Retrievability averages
 */
export function computeRetentionAnalytics(
  cards: readonly Flashcard[],
  reviewLogs: readonly ReviewLog[],
  now: Date = new Date(),
): RetentionAnalytics {
  const todayStart = startOfLocalDay(now);
  const todayKey = toLocalDateKey(todayStart);

  let matureCards = 0;
  let youngCards = 0;
  let learningCards = 0;
  let newCards = 0;
  let suspendedCards = 0;

  let stabilitySum = 0;
  let stabilityCount = 0;
  let difficultySum = 0;
  let difficultyCount = 0;
  let retrievabilitySum = 0;
  let retrievabilityCount = 0;

  const intervalCounts = {
    new: 0,
    learning: 0,
    d1_3: 0,
    d4_7: 0,
    d8_21: 0,
    d22_60: 0,
    d60plus: 0,
  };

  for (const card of cards) {
    if (card.suspended) {
      suspendedCards += 1;
      continue;
    }

    if (card.fsrs.state === 'new') {
      newCards += 1;
      intervalCounts.new += 1;
    } else if (card.fsrs.state === 'learning' || card.fsrs.state === 'relearning') {
      learningCards += 1;
      intervalCounts.learning += 1;
    } else {
      const days = card.fsrs.scheduledDays;
      if (days >= 21) {
        matureCards += 1;
      } else {
        youngCards += 1;
      }

      if (days <= 3) intervalCounts.d1_3 += 1;
      else if (days <= 7) intervalCounts.d4_7 += 1;
      else if (days <= 21) intervalCounts.d8_21 += 1;
      else if (days <= 60) intervalCounts.d22_60 += 1;
      else intervalCounts.d60plus += 1;
    }

    if (card.fsrs.stability > 0) {
      stabilitySum += card.fsrs.stability;
      stabilityCount += 1;
      retrievabilitySum += getCardCurrentRetrievability(card.fsrs, now);
      retrievabilityCount += 1;
    }
    if (card.fsrs.difficulty > 0) {
      difficultySum += card.fsrs.difficulty;
      difficultyCount += 1;
    }
  }

  // Review logs & True Retention %
  const reviewsByDay = new Map<string, number>();
  const ratingCounts: Record<FsrsRating, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  let reviewStatePassed = 0;
  let reviewStateTotal = 0;
  let allPassed = 0;

  for (const log of reviewLogs) {
    ratingCounts[log.rating] += 1;
    const key = toLocalDateKey(new Date(log.reviewedAt));
    reviewsByDay.set(key, (reviewsByDay.get(key) ?? 0) + 1);

    if (log.rating >= 2) {
      allPassed += 1;
    }
    if (log.stateBefore === 'review') {
      reviewStateTotal += 1;
      if (log.rating >= 2) {
        reviewStatePassed += 1;
      }
    }
  }

  const trueRetentionPct =
    reviewStateTotal > 0
      ? round2((reviewStatePassed / reviewStateTotal) * 100)
      : reviewLogs.length > 0
        ? round2((allPassed / reviewLogs.length) * 100)
        : 0;

  // Streaks
  let currentStreakDays = 0;
  for (let offset = 0; offset < 365; offset += 1) {
    const day = new Date(todayStart.getTime() - offset * MS_PER_DAY);
    const count = reviewsByDay.get(toLocalDateKey(day)) ?? 0;
    if (count > 0) {
      currentStreakDays += 1;
    } else if (offset === 0) {
      // Allow streak up to yesterday if user hasn't reviewed today yet
      continue;
    } else {
      break;
    }
  }

  const sortedDayKeys = [...reviewsByDay.keys()].sort();
  let longestStreakDays = 0;
  let running = 0;
  let prevDayMs: number | null = null;
  for (const key of sortedDayKeys) {
    const [y, m, d] = key.split('-').map(Number);
    const ms = new Date(y, m - 1, d).getTime();
    if (prevDayMs !== null && Math.round((ms - prevDayMs) / MS_PER_DAY) === 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreakDays) longestStreakDays = running;
    prevDayMs = ms;
  }

  // 16-week (112-day) Review Heatmap aligned to weeks
  const weeks = 16;
  const totalDays = weeks * 7;
  const heatmapStart = new Date(todayStart.getTime() - (totalDays - 1) * MS_PER_DAY);
  const maxDailyCount = Math.max(4, ...reviewsByDay.values());
  const heatmap: HeatmapCell[] = [];

  for (let i = 0; i < totalDays; i += 1) {
    const day = new Date(heatmapStart.getTime() + i * MS_PER_DAY);
    const dateKey = toLocalDateKey(day);
    const count = reviewsByDay.get(dateKey) ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count > 0) {
      const ratio = count / maxDailyCount;
      if (ratio <= 0.25) level = 1;
      else if (ratio <= 0.5) level = 2;
      else if (ratio <= 0.75) level = 3;
      else level = 4;
    }
    heatmap.push({
      dateKey,
      count,
      level,
      weekIndex: Math.floor(i / 7),
      dayOfWeek: i % 7,
    });
  }

  // 14-day Future Due Forecast
  const forecastDays = 14;
  const futureDue: FutureDueBucket[] = [];
  for (let offset = 0; offset < forecastDays; offset += 1) {
    const dayStartMs = todayStart.getTime() + offset * MS_PER_DAY;
    const dayEndMs = dayStartMs + MS_PER_DAY;
    let reviewCount = 0;
    let learningCount = 0;

    for (const card of cards) {
      if (card.suspended || card.fsrs.state === 'new') continue;
      const dueMs = new Date(card.fsrs.dueAt).getTime();
      const belongsToDay =
        offset === 0
          ? dueMs < dayEndMs
          : dueMs >= dayStartMs && dueMs < dayEndMs;
      if (!belongsToDay) continue;

      if (card.fsrs.state === 'review') reviewCount += 1;
      else learningCount += 1;
    }

    futureDue.push({
      dayOffset: offset,
      label: offset === 0 ? 'Today' : `+${offset}d`,
      reviewCount,
      learningCount,
      total: reviewCount + learningCount,
    });
  }

  const intervalDistribution: IntervalBucket[] = [
    { label: 'New', count: intervalCounts.new },
    { label: 'Learn', count: intervalCounts.learning },
    { label: '1–3d', count: intervalCounts.d1_3 },
    { label: '4–7d', count: intervalCounts.d4_7 },
    { label: '8–21d', count: intervalCounts.d8_21 },
    { label: '22–60d', count: intervalCounts.d22_60 },
    { label: '60d+', count: intervalCounts.d60plus },
  ];

  return {
    totalCards: cards.length,
    matureCards,
    youngCards,
    learningCards,
    newCards,
    suspendedCards,
    totalReviews: reviewLogs.length,
    reviewsToday: reviewsByDay.get(todayKey) ?? 0,
    trueRetentionPct,
    currentStreakDays,
    longestStreakDays,
    avgStabilityDays: stabilityCount > 0 ? round2(stabilitySum / stabilityCount) : 0,
    avgDifficulty: difficultyCount > 0 ? round2(difficultySum / difficultyCount) : 0,
    avgRetrievabilityPct:
      retrievabilityCount > 0 ? round2((retrievabilitySum / retrievabilityCount) * 100) : 0,
    ratingCounts,
    heatmap,
    futureDue,
    intervalDistribution,
  };
}
