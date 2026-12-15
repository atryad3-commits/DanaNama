import {
  DifficultyLevel,
  KnowledgeQuestion,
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

export function computeKnowledgeAnalytics(
  questions: KnowledgeQuestion[],
  meta: UserKnowledgeMeta
): KnowledgeAnalytics {
  const now = new Date();
  const todayKey = toLocalDayKey(now);

  const dayLabelsMap = new Map<string, DailyActivityPoint>();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    const key = toLocalDayKey(dt);
    const label = new Intl.DateTimeFormat('fa-IR', {weekday: 'short'}).format(dt);
    dayLabelsMap.set(key, {dateKey: key, label, total: 0, correct: 0});
  }

  let todayAnswered = 0;
  let todayCorrect = 0;
  let dueForSmartReviewCount = 0;

  for (const q of questions) {
    const history = q.answerHistory || [];
    if (history.length > 0 && !history[0].isCorrect) {
      dueForSmartReviewCount += 1;
    } else if (q.shownCount === 0) {
      dueForSmartReviewCount += 1;
    }

    for (const ans of history) {
      const parsed = new Date(ans.answeredAt);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = toLocalDayKey(parsed);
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

  const dailyGoal = Math.max(1, meta.dailyGoal || 10);
  const dailyGoalPercent = Math.min(100, Math.round((todayAnswered / dailyGoal) * 100));

  const categoryMastery: CategoryMasteryPoint[] = Object.values(QuestionCategory).map((cat) => {
    const items = questions.filter((q) => q.category === cat);
    const seenQuestions = items.filter((q) => q.shownCount > 0).length;
    let totalAnswers = 0;
    let totalCorrect = 0;
    for (const item of items) {
      totalAnswers += item.answerHistory.length;
      totalCorrect += item.answerHistory.filter((a) => a.isCorrect).length;
    }
    return {
      category: cat,
      totalQuestions: items.length,
      seenQuestions,
      totalAnswers,
      accuracy: totalAnswers > 0 ? Math.round((totalCorrect / totalAnswers) * 100) : null,
    };
  });

  const totalCount = questions.length || 1;
  const difficultyDistribution = Object.values(DifficultyLevel).map((difficulty) => {
    const count = questions.filter((q) => normalizeDifficultyLevel(q.difficulty) === difficulty).length;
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
