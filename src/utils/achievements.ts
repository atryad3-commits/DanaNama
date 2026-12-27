import {
  ExamSessionRecord,
  KnowledgeQuestion,
  LocalUserProfile,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  ReviewStateRecord,
} from '../types/knowledge';

export interface ActivityDayCell {
  dateKey: string; // YYYY-MM-DD (local time)
  label: string;
  count: number;
  correctCount: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export function toLocalDateKey(input: string | Date): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildActivityHeatmap(
  history: ProfileAnswerHistoryEntry[],
  days = 90,
  now: Date = new Date()
): ActivityDayCell[] {
  const counts = new Map<string, {count: number; correctCount: number}>();
  for (const row of history) {
    const key = toLocalDateKey(row.answeredAt);
    if (!key) continue;
    const cur = counts.get(key) ?? {count: 0, correctCount: 0};
    cur.count += 1;
    if (row.isCorrect) cur.correctCount += 1;
    counts.set(key, cur);
  }

  const formatter = new Intl.DateTimeFormat('fa-IR', {
    month: 'short',
    day: 'numeric',
  });

  const cells: ActivityDayCell[] = [];
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - (days - 1));

  for (let i = 0; i < days; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = toLocalDateKey(d);
    const entry = counts.get(key) ?? {count: 0, correctCount: 0};
    const level: 0 | 1 | 2 | 3 | 4 =
      entry.count === 0
        ? 0
        : entry.count <= 3
          ? 1
          : entry.count <= 8
            ? 2
            : entry.count <= 15
              ? 3
              : 4;
    cells.push({
      dateKey: key,
      label: formatter.format(d),
      count: entry.count,
      correctCount: entry.correctCount,
      level,
    });
  }

  return cells;
}

export function countConsecutiveStudyDays(
  history: ProfileAnswerHistoryEntry[],
  now: Date = new Date()
): number {
  const daySet = new Set<string>();
  for (const row of history) {
    const key = toLocalDateKey(row.answeredAt);
    if (key) daySet.add(key);
  }

  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = toLocalDateKey(cursor);
  // Allow streak to continue if user studied yesterday even if not yet today
  if (!daySet.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  while (daySet.has(toLocalDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export interface AchievementBadge {
  id: string;
  title: string;
  description: string;
  current: number;
  target: number;
  unlocked: boolean;
  progressPercent: number;
}

export function computeProfileAchievements(params: {
  profile: LocalUserProfile;
  history: ProfileAnswerHistoryEntry[];
  examSessions: ExamSessionRecord[];
  reviewStates: ReviewStateRecord[];
  bookmarkCount: number;
  noteCount: number;
}): AchievementBadge[] {
  const {profile, history, examSessions, reviewStates, bookmarkCount, noteCount} = params;
  const studyDays = countConsecutiveStudyDays(history);
  const masteredCards = reviewStates.filter((r) => !r.deletedAt && r.box >= 4).length;

  const uniqueCategoriesCorrect = new Set<QuestionCategory>();
  for (const row of history) {
    if (row.isCorrect) uniqueCategoriesCorrect.add(row.category);
  }

  const highScoreExams = examSessions.filter((s) =>
    (s.configSnapshot.negativeMarking ? s.netPercent : s.rawAccuracyPercent) >= 80
  ).length;

  const defs: Array<{id: string; title: string; description: string; current: number; target: number}> = [
    {
      id: 'first-steps',
      title: 'گام نخست',
      description: 'پاسخ به حداقل ۱۰ سوال',
      current: profile.totalAnswered,
      target: 10,
    },
    {
      id: 'century-scholar',
      title: 'پژوهشگر صدتایی',
      description: 'ثبت ۱۰۰ پاسخ در سابقه پروفایل',
      current: profile.totalAnswered,
      target: 100,
    },
    {
      id: 'streak-10',
      title: 'تمرکز پیوسته',
      description: 'ثبت زنجیره ۱۰ پاسخ درست پیاپی',
      current: profile.bestStreak,
      target: 10,
    },
    {
      id: 'first-exam',
      title: 'اولین کارنامه',
      description: 'تکمیل اولین آزمون زمان‌دار یا تخصصی',
      current: examSessions.length,
      target: 1,
    },
    {
      id: 'exam-ace',
      title: 'درخشش در آزمون',
      description: 'کسب حداقل ۸۰٪ در یک آزمون',
      current: highScoreExams,
      target: 1,
    },
    {
      id: 'daily-rhythm',
      title: 'عادت مطالعه',
      description: 'مطالعه در ۷ روز پیاپی',
      current: studyDays,
      target: 7,
    },
    {
      id: 'leitner-master',
      title: 'حافظه بلندمدت',
      description: 'رساندن ۱۰ سوال به جعبه ۴ یا ۵ لایتنر',
      current: masteredCards,
      target: 10,
    },
    {
      id: 'broad-mind',
      title: 'دانش همه‌جانبه',
      description: 'پاسخ درست در ۸ دسته‌بندی مختلف',
      current: uniqueCategoriesCorrect.size,
      target: 8,
    },
    {
      id: 'organized-notes',
      title: 'دفترچه منظم',
      description: 'ثبت مجموعاً ۵ نشانک یا یادداشت شخصی',
      current: bookmarkCount + noteCount,
      target: 5,
    },
  ];

  return defs.map((d) => {
    const progressPercent = Math.min(100, Math.round((Math.min(d.current, d.target) / d.target) * 100));
    return {
      ...d,
      unlocked: d.current >= d.target,
      progressPercent,
    };
  });
}

export interface WeeklyChallengeSummary {
  weekLabel: string;
  title: string;
  description: string;
  current: number;
  target: number;
  unit: string;
  completed: boolean;
  progressPercent: number;
  weeklyAnswers: number;
  weeklyAccuracy: number;
  daysLeft: number;
}

function getWeekWindow(now: Date): {start: Date; end: Date; weekIndex: number; daysLeft: number} {
  // Week starts Saturday (Iranian calendar convention: Sat=0..Fri=6)
  const dayOffset = (now.getDay() + 1) % 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const weekIndex = Math.floor(start.getTime() / (7 * 24 * 60 * 60 * 1000));
  const daysLeft = Math.max(0, 7 - dayOffset);
  return {start, end, weekIndex, daysLeft};
}

export function computeWeeklyChallenge(
  history: ProfileAnswerHistoryEntry[],
  examSessions: ExamSessionRecord[],
  now: Date = new Date()
): WeeklyChallengeSummary {
  const {start, end, weekIndex, daysLeft} = getWeekWindow(now);
  const startMs = start.getTime();
  const endMs = end.getTime();

  const weekRows = history.filter((row) => {
    const t = Date.parse(row.answeredAt);
    return !Number.isNaN(t) && t >= startMs && t < endMs;
  });
  const weekExams = examSessions.filter((s) => {
    const t = Date.parse(s.completedAt);
    return !Number.isNaN(t) && t >= startMs && t < endMs;
  });

  const weeklyAnswers = weekRows.length;
  const weeklyCorrect = weekRows.filter((r) => r.isCorrect).length;
  const weeklyAccuracy = weeklyAnswers > 0 ? Math.round((weeklyCorrect / weeklyAnswers) * 100) : 0;
  const weekDaysActive = new Set(weekRows.map((r) => toLocalDateKey(r.answeredAt))).size;

  const rotations = [
    {
      title: 'چالش هفتگی: استمرار هوشمند',
      description: 'پاسخ به ۴۰ سوال در طول این هفته',
      current: weeklyAnswers,
      target: 40,
      unit: 'پاسخ',
    },
    {
      title: 'چالش هفتگی: دقت بالا',
      description: 'ثبت ۲۵ پاسخ صحیح در این هفته',
      current: weeklyCorrect,
      target: 25,
      unit: 'پاسخ درست',
    },
    {
      title: 'چالش هفتگی: ریتم روزانه',
      description: 'فعالیت مطالعاتی در ۵ روز متفاوت این هفته',
      current: weekDaysActive,
      target: 5,
      unit: 'روز',
    },
    {
      title: 'چالش هفتگی: آمادگی آزمون',
      description: 'تکمیل ۲ آزمون متنوع در این هفته',
      current: weekExams.length,
      target: 2,
      unit: 'آزمون',
    },
  ];

  const picked = rotations[Math.abs(weekIndex) % rotations.length];
  const progressPercent = Math.min(
    100,
    Math.round((Math.min(picked.current, picked.target) / picked.target) * 100)
  );

  const fmt = new Intl.DateTimeFormat('fa-IR', {month: 'short', day: 'numeric'});
  const endInclusive = new Date(end.getTime() - 1);

  return {
    weekLabel: `${fmt.format(start)} تا ${fmt.format(endInclusive)}`,
    title: picked.title,
    description: picked.description,
    current: picked.current,
    target: picked.target,
    unit: picked.unit,
    completed: picked.current >= picked.target,
    progressPercent,
    weeklyAnswers,
    weeklyAccuracy,
    daysLeft,
  };
}

export interface CategoryMasteryItem {
  category: QuestionCategory;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  accuracyPercent: number;
  coveragePercent: number;
}

export function buildCategoryMasteryList(
  questions: KnowledgeQuestion[],
  history: ProfileAnswerHistoryEntry[]
): CategoryMasteryItem[] {
  const activeQuestions = questions.filter((q) => !q.deletedAt);
  const totalByCat = new Map<QuestionCategory, number>();
  for (const q of activeQuestions) {
    totalByCat.set(q.category, (totalByCat.get(q.category) ?? 0) + 1);
  }

  const statByCat = new Map<QuestionCategory, {answered: number; correct: number; uniqueIds: Set<string>}>();
  for (const row of history) {
    const cur = statByCat.get(row.category) ?? {answered: 0, correct: 0, uniqueIds: new Set<string>()};
    cur.answered += 1;
    if (row.isCorrect) cur.correct += 1;
    cur.uniqueIds.add(row.questionId);
    statByCat.set(row.category, cur);
  }

  const categories = new Set<QuestionCategory>([...totalByCat.keys(), ...statByCat.keys()]);
  return Array.from(categories)
    .map((category) => {
      const totalQuestions = totalByCat.get(category) ?? 0;
      const stat = statByCat.get(category);
      const answeredCount = stat?.answered ?? 0;
      const correctCount = stat?.correct ?? 0;
      const accuracyPercent = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
      const coveragePercent =
        totalQuestions > 0 ? Math.min(100, Math.round(((stat?.uniqueIds.size ?? 0) / totalQuestions) * 100)) : 0;
      return {
        category,
        totalQuestions,
        answeredCount,
        correctCount,
        accuracyPercent,
        coveragePercent,
      };
    })
    .sort((a, b) => b.answeredCount - a.answeredCount || b.totalQuestions - a.totalQuestions);
}

export interface LeaderboardEntry {
  profileId: string;
  displayName: string;
  username: string;
  avatarColor: string;
  totalScore: number;
  totalAnswered: number;
  accuracyPercent: number;
  bestStreak: number;
  isCurrent: boolean;
}

export function buildProfileLeaderboard(
  profiles: LocalUserProfile[],
  activeProfileId: string
): LeaderboardEntry[] {
  return profiles
    .map((p) => ({
      profileId: p.id,
      displayName: p.displayName,
      username: p.username,
      avatarColor: p.avatarColor,
      totalScore: p.totalScore,
      totalAnswered: p.totalAnswered,
      accuracyPercent: p.totalAnswered > 0 ? Math.round((p.totalCorrect / p.totalAnswered) * 100) : 0,
      bestStreak: p.bestStreak,
      isCurrent: p.id === activeProfileId,
    }))
    .sort(
      (a, b) =>
        b.totalScore - a.totalScore ||
        b.accuracyPercent - a.accuracyPercent ||
        b.totalAnswered - a.totalAnswered
    );
}
