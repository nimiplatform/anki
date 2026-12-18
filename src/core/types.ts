export type CardType = 'basic' | 'reversed' | 'cloze';

export type CardState = 'new' | 'learning' | 'review' | 'relearning';

export type FsrsRating = 1 | 2 | 3 | 4;

export interface FsrsCardState {
  readonly state: CardState;
  readonly stability: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly reps: number;
  readonly lapses: number;
  readonly learningStep: number;
  readonly dueAt: string;
  readonly lastReviewAt: string | null;
}

export interface Deck {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly dailyNewLimit: number;
  readonly dailyReviewLimit: number;
  readonly createdAt: string;
}

export interface Flashcard {
  readonly id: string;
  readonly noteId: string;
  readonly deckId: string;
  readonly type: CardType;
  readonly front: string;
  readonly back: string;
  readonly clozeIndex?: number;
  readonly direction?: 'forward' | 'reverse';
  readonly tags: readonly string[];
  readonly mnemonic?: string;
  readonly suspended: boolean;
  readonly fsrs: FsrsCardState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReviewLog {
  readonly id: string;
  readonly cardId: string;
  readonly deckId: string;
  readonly rating: FsrsRating;
  readonly stateBefore: CardState;
  readonly stateAfter: CardState;
  readonly stabilityBefore: number;
  readonly stabilityAfter: number;
  readonly difficultyAfter: number;
  readonly retrievability: number;
  readonly scheduledDays: number;
  readonly elapsedDays: number;
  readonly reviewDurationMs: number;
  readonly reviewedAt: string;
}

export interface FsrsConfig {
  readonly desiredRetention: number;
  readonly maxIntervalDays: number;
  readonly weights: readonly number[];
  readonly learningStepsMinutes: readonly number[];
  readonly relearningStepsMinutes: readonly number[];
}

export interface AnkiWorkspaceState {
  readonly decks: readonly Deck[];
  readonly cards: readonly Flashcard[];
  readonly reviewLogs: readonly ReviewLog[];
  readonly fsrsConfig: FsrsConfig;
  readonly activeDeckId: string | null;
}

export interface ScheduleOptionPreview {
  readonly rating: FsrsRating;
  readonly label: 'Again' | 'Hard' | 'Good' | 'Easy';
  readonly shortcut: '1' | '2' | '3' | '4';
  readonly intervalLabel: string;
  readonly nextState: CardState;
  readonly nextDueAt: string;
  readonly scheduledDays: number;
  readonly stability: number;
  readonly difficulty: number;
  readonly retrievability: number;
}

export interface NoteDraftInput {
  readonly deckId: string;
  readonly type: CardType;
  readonly front: string;
  readonly back: string;
  readonly tags: readonly string[];
  readonly mnemonic?: string;
}
