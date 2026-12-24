import {
  DifficultyLevel,
  KnowledgeQuestion,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {normalizeDifficultyLevel} from './difficulty';

export interface DailyActivityPoint {
  dateKey: string;
  label: string;
  total: number;
  correct: number;
}

export interface CategoryMasteryPoint {
  category: QuestionCategory;
  totalQuestions: number;
  seenQuestions: number;
  totalAnswers: number;
  accuracy: number | null;
}

export interface ProfileQuestionStats {
  totalAns: number;
  correctAns: number;
  lastIsCorrect: boolean | null;
  lastAnsweredAt: string | null;
}

export interface KnowledgeAnalytics {
  todayAnswered: number;
  todayCorrect: number;
  dailyGoal: number;
  dailyGoalPercent: number;
  last7Days: DailyActivityPoint[];
  categoryMastery: CategoryMasteryPoint[];
  dueForSmartReviewCount: number;
  difficultyDistribution: Array<{
    difficulty: DifficultyLevel;
    count: number;
    percent: number;
  }>;
}

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Single O(H) pass building per-question stats for the active local user profile.
 * Assumes profileHistory is sorted newest-first, while still checking timestamps safely.
 */
export function buildProfileQuestionStatsMap(
  profileHistory?: readonly ProfileAnswerHistoryEntry[]
): Map<string, ProfileQuestionStats> {
  const map = new Map<string, ProfileQuestionStats>();
  if (!profileHistory || profileHistory.length === 0) return map;

  for (let i = 0; i < profileHistory.length; i += 1) {
    const entry = profileHistory[i];
    const existing = map.get(entry.questionId);
    if (!existing) {
      map.set(entry.questionId, {
        totalAns: 1,
        correctAns: entry.isCorrect ? 1 : 0,
        lastIsCorrect: entry.isCorrect,
        lastAnsweredAt: entry.answeredAt,
      });
    } else {
      existing.totalAns += 1;
      if (entry.isCorrect) existing.correctAns += 1;
      if (!existing.lastAnsweredAt || entry.answeredAt > existing.lastAnsweredAt) {
        existing.lastAnsweredAt = entry.answeredAt;
        existing.lastIsCorrect = entry.isCorrect;
      }
    }
  }
  return map;
}

export function computeKnowledgeAnalytics(
  questions: KnowledgeQuestion[],
  meta: UserKnowledgeMeta,
  profileHistory?: readonly ProfileAnswerHistoryEntry[]
): KnowledgeAnalytics {
  const useProfileHistory = profileHistory !== undefined;
  const now = new Date();
  const todayKey = toLocalDayKey(now);

  const dayLabelsMap = new Map<string, DailyActivityPoint>();
  const startOfWindow = new Date(now);
  startOfWindow.setHours(0, 0, 0, 0);
  startOfWindow.setDate(startOfWindow.getDate() - 6);
  const windowStartMs = startOfWindow.getTime();

  const weekdayFormatter = new Intl.DateTimeFormat('fa-IR', {weekday: 'short'});
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    const key = toLocalDayKey(dt);
    dayLabelsMap.set(key, {
      dateKey: key,
      label: weekdayFormatter.format(dt),
      total: 0,
      correct: 0,
    });
  }

  const allCategories = Object.values(QuestionCategory);
  const catStatsMap = new Map<
    QuestionCategory,
    {total: number; seen: number; answers: number; correct: number}
  >();
  for (const cat of allCategories) {
    catStatsMap.set(cat, {total: 0, seen: 0, answers: 0, correct: 0});
  }

  const allDifficulties = Object.values(DifficultyLevel);
  const diffCountMap = new Map<DifficultyLevel, number>();
  for (const d of allDifficulties) {
    diffCountMap.set(d, 0);
  }

  let todayAnswered = 0;
  let todayCorrect = 0;
  let dueForSmartReviewCount = 0;

  if (useProfileHistory) {
    const profileStatsMap = buildProfileQuestionStatsMap(profileHistory);

    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      const pStat = profileStatsMap.get(q.id);
      if (!pStat || pStat.lastIsCorrect === false) {
        dueForSmartReviewCount += 1;
      }

      const catStat = catStatsMap.get(q.category);
      if (catStat) {
        catStat.total += 1;
        if (pStat && pStat.totalAns > 0) catStat.seen += 1;
      }

      const normDiff = normalizeDifficultyLevel(q.difficulty);
      diffCountMap.set(normDiff, (diffCountMap.get(normDiff) ?? 0) + 1);
    }

    for (let i = 0; i < profileHistory.length; i += 1) {
      const entry = profileHistory[i];
      const catStat = catStatsMap.get(entry.category);
      if (catStat) {
        catStat.answers += 1;
        if (entry.isCorrect) catStat.correct += 1;
      }
      const ts = Date.parse(entry.answeredAt);
      if (!Number.isNaN(ts) && ts >= windowStartMs) {
        const key = toLocalDayKey(new Date(ts));
        if (key === todayKey) {
          todayAnswered += 1;
          if (entry.isCorrect) todayCorrect += 1;
        }
        const bucket = dayLabelsMap.get(key);
        if (bucket) {
          bucket.total += 1;
          if (entry.isCorrect) bucket.correct += 1;
        }
      }
    }
  } else {
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      const history = q.answerHistory || [];
      const hLen = history.length;

      if ((hLen > 0 && !history[0].isCorrect) || q.shownCount === 0) {
        dueForSmartReviewCount += 1;
      }

      const catStat = catStatsMap.get(q.category);
      if (catStat) {
        catStat.total += 1;
        if (q.shownCount > 0) catStat.seen += 1;
        catStat.answers += hLen;
      }

      const normDiff = normalizeDifficultyLevel(q.difficulty);
      diffCountMap.set(normDiff, (diffCountMap.get(normDiff) ?? 0) + 1);

      if (hLen > 0) {
        let qCorrect = 0;
        for (let j = 0; j < hLen; j += 1) {
          const ans = history[j];
          if (ans.isCorrect) qCorrect += 1;
          const ts = Date.parse(ans.answeredAt);
          if (!Number.isNaN(ts) && ts >= windowStartMs) {
            const key = toLocalDayKey(new Date(ts));
            if (key === todayKey) {
              todayAnswered += 1;
              if (ans.isCorrect) todayCorrect += 1;
            }
            const bucket = dayLabelsMap.get(key);
            if (bucket) {
              bucket.total += 1;
              if (ans.isCorrect) bucket.correct += 1;
            }
          }
        }
        if (catStat) catStat.correct += qCorrect;
      }
    }
  }

  const dailyGoal = Math.max(1, meta.dailyGoal || 10);
  const dailyGoalPercent = Math.min(100, Math.round((todayAnswered / dailyGoal) * 100));

  const categoryMastery: CategoryMasteryPoint[] = allCategories.map((cat) => {
    const s = catStatsMap.get(cat)!;
    return {
      category: cat,
      totalQuestions: s.total,
      seenQuestions: s.seen,
      totalAnswers: s.answers,
      accuracy: s.answers > 0 ? Math.round((s.correct / s.answers) * 100) : null,
    };
  });

  const totalCount = questions.length || 1;
  const difficultyDistribution = allDifficulties.map((difficulty) => {
    const count = diffCountMap.get(difficulty) ?? 0;
    return {
      difficulty,
      count,
      percent: Math.round((count / totalCount) * 100),
    };
  });

  return {
    todayAnswered,
    todayCorrect,
    dailyGoal,
    dailyGoalPercent,
    last7Days: Array.from(dayLabelsMap.values()),
    categoryMastery,
    dueForSmartReviewCount,
    difficultyDistribution,
  };
}
