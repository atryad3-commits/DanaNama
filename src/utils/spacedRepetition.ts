import {LeitnerBox, ReviewQuality, ReviewStateRecord} from '../types/knowledge';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_EASE_FACTOR = 2.5;
export const MIN_EASE_FACTOR = 1.3;
export const MAX_INTERVAL_DAYS = 180;

export function makeCompositeProfileKey(profileId: string, questionId: string): string {
  return `${profileId}::${questionId}`;
}

export function createInitialReviewState(
  profileId: string,
  questionId: string,
  nowIso = new Date().toISOString()
): ReviewStateRecord {
  return {
    id: makeCompositeProfileKey(profileId, questionId),
    profileId,
    questionId,
    box: 1,
    easeFactor: DEFAULT_EASE_FACTOR,
    intervalDays: 0,
    repetitions: 0,
    lapses: 0,
    lastQuality: null,
    lastReviewedAt: null,
    nextReviewAt: nowIso,
    updatedAt: nowIso,
    revision: 1,
    deletedAt: null,
  };
}

/**
 * Maps an SM-2 / Leitner quality score (1=Again, 2=Hard, 3=Good, 4=Easy)
 * to a classic 1..5 Leitner box and computes next review interval using SM-2 math.
 */
export function applyReviewRating(
  existing: ReviewStateRecord | null,
  profileId: string,
  questionId: string,
  quality: ReviewQuality,
  now: Date = new Date()
): ReviewStateRecord {
  const nowIso = now.toISOString();
  const base = existing ?? createInitialReviewState(profileId, questionId, nowIso);

  let easeFactor = base.easeFactor;
  let intervalDays = base.intervalDays;
  let repetitions = base.repetitions;
  let lapses = base.lapses;
  let box: LeitnerBox = base.box;

  // Map 1..4 button rating to standard SM-2 0..5 quality scale
  const sm2Q = quality === 1 ? 1 : quality === 2 ? 3 : quality === 3 ? 4 : 5;

  if (quality === 1) {
    // Again: reset card back to Box 1 and review within 10 minutes
    repetitions = 0;
    lapses += 1;
    intervalDays = 0;
    box = 1;
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round((easeFactor - 0.2) * 100) / 100);
  } else {
    repetitions += 1;
    // Standard SM-2 EF adjustment
    const delta = 0.1 - (5 - sm2Q) * (0.08 + (5 - sm2Q) * 0.02);
    easeFactor = Math.max(MIN_EASE_FACTOR, Math.round((easeFactor + delta) * 100) / 100);

    if (quality === 2) {
      // Hard: gentle interval growth, hold or advance slowly
      if (repetitions === 1) {
        intervalDays = 1;
      } else {
        intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
      }
      box = Math.min(5, Math.max(1, box)) as LeitnerBox;
    } else if (quality === 3) {
      // Good: standard SM-2 progression
      if (repetitions === 1) {
        intervalDays = 1;
      } else if (repetitions === 2) {
        intervalDays = 4;
      } else {
        intervalDays = Math.max(2, Math.round(intervalDays * easeFactor));
      }
      box = Math.min(5, box + 1) as LeitnerBox;
    } else {
      // Easy: accelerated spacing
      if (repetitions === 1) {
        intervalDays = 4;
      } else if (repetitions === 2) {
        intervalDays = 10;
      } else {
        intervalDays = Math.max(4, Math.round(intervalDays * easeFactor * 1.3));
      }
      box = Math.min(5, box + (box <= 3 ? 2 : 1)) as LeitnerBox;
    }

    intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
  }

  // Re-surface "Again" cards soon (~10 min) so user can reinforce immediately
  const nextReviewMs =
    intervalDays === 0 ? now.getTime() + 10 * 60 * 1000 : now.getTime() + intervalDays * MS_PER_DAY;

  return {
    ...base,
    id: makeCompositeProfileKey(profileId, questionId),
    profileId,
    questionId,
    box,
    easeFactor,
    intervalDays,
    repetitions,
    lapses,
    lastQuality: quality,
    lastReviewedAt: nowIso,
    nextReviewAt: new Date(nextReviewMs).toISOString(),
    updatedAt: nowIso,
    revision: (existing?.revision ?? 0) + 1,
    deletedAt: null,
  };
}

export function qualityFromAnswerCorrectness(isCorrect: boolean): ReviewQuality {
  return isCorrect ? 3 : 1;
}

export function isReviewDue(state: ReviewStateRecord, nowMs: number = Date.now()): boolean {
  if (state.deletedAt) return false;
  const nextMs = Date.parse(state.nextReviewAt);
  if (Number.isNaN(nextMs)) return true;
  return nextMs <= nowMs;
}

export interface ReviewQueueSummary {
  totalTracked: number;
  dueCount: number;
  overdueCount: number;
  masteredCount: number; // box >= 4
  boxCounts: Record<LeitnerBox, number>;
}

export function summarizeReviewStates(
  states: ReviewStateRecord[],
  activeQuestionIds: Set<string>,
  nowMs: number = Date.now()
): ReviewQueueSummary {
  const boxCounts: Record<LeitnerBox, number> = {1: 0, 2: 0, 3: 0, 4: 0, 5: 0};
  let totalTracked = 0;
  let dueCount = 0;
  let overdueCount = 0;
  let masteredCount = 0;

  for (const state of states) {
    if (state.deletedAt) continue;
    if (!activeQuestionIds.has(state.questionId)) continue;
    totalTracked += 1;
    const clampedBox = Math.min(5, Math.max(1, state.box)) as LeitnerBox;
    boxCounts[clampedBox] += 1;
    if (clampedBox >= 4) masteredCount += 1;

    const nextMs = Date.parse(state.nextReviewAt);
    if (Number.isNaN(nextMs) || nextMs <= nowMs) {
      dueCount += 1;
      if (!Number.isNaN(nextMs) && nowMs - nextMs > MS_PER_DAY) {
        overdueCount += 1;
      }
    }
  }

  return {
    totalTracked,
    dueCount,
    overdueCount,
    masteredCount,
    boxCounts,
  };
}

export function previewNextIntervalLabel(
  existing: ReviewStateRecord | null,
  profileId: string,
  questionId: string,
  quality: ReviewQuality
): string {
  const simulated = applyReviewRating(existing, profileId, questionId, quality);
  if (simulated.intervalDays === 0) return '۱۰ دقیقه دیگر';
  if (simulated.intervalDays === 1) return 'فردا';
  if (simulated.intervalDays < 30) return `${new Intl.NumberFormat('fa-IR').format(simulated.intervalDays)} روز`;
  const months = Math.round((simulated.intervalDays / 30) * 10) / 10;
  return `${new Intl.NumberFormat('fa-IR').format(months)} ماه`;
}

export const LEITNER_BOX_LABELS: Record<LeitnerBox, {title: string; hint: string}> = {
  1: {title: 'جعبه ۱', hint: 'تازه و نیازمند تکرار فوری'},
  2: {title: 'جعبه ۲', hint: 'در حال تثبیت اولیه'},
  3: {title: 'جعبه ۳', hint: 'آشنایی نسبی'},
  4: {title: 'جعبه ۴', hint: 'یادآوری خوب و بلندمدت'},
  5: {title: 'جعبه ۵', hint: 'تسلط کامل'},
};
