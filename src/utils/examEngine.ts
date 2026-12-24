import {
  ExamConfig,
  ExamItemResult,
  ExamModeType,
  KnowledgeQuestion,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
} from '../types/knowledge';
import {buildProfileQuestionStatsMap} from './analytics';
import {calculateNegativeMarkingPenalty, getDifficultyMeta} from './difficulty';
import {cryptoRandomInt, cryptoShuffle, shuffleOptionsWithCorrectIndex} from './random';

export interface ExamPresetDefinition {
  mode: ExamModeType;
  title: string;
  shortTitle: string;
  summary: string;
  rulesLine: string;
  defaults: Omit<ExamConfig, 'mode' | 'title'>;
}

export const EXAM_PRESETS: readonly ExamPresetDefinition[] = [
  {
    mode: 'timed-standard',
    title: 'آزمون استاندارد زمان‌دار',
    shortTitle: 'زمان‌دار',
    summary: 'مجموعه‌ای متنوع با زمان کل مشخص، رفت‌وبرگشت آزاد بین سوالات و تصحیح در پایان آزمون.',
    rulesLine: 'زمان کل · نشانه‌گذاری · کارنامه پایانی',
    defaults: {
      questionCount: 15,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'total',
      totalDurationSec: 600,
      perQuestionSec: 25,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'end',
      allowSkipAndReturn: true,
      shuffleOptions: true,
    },
  },
  {
    mode: 'speed-blitz',
    title: 'آزمون سرعتی (رگباری)',
    shortTitle: 'سرعتی',
    summary: 'هر سوال تایمر معکوس مستقل دارد؛ با اتمام زمان به‌صورت خودکار به سوال بعدی منتقل می‌شوید.',
    rulesLine: 'تایمر هر سوال · بازخورد فوری · تمرکز بالا',
    defaults: {
      questionCount: 12,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 8,
      timingMode: 'per-question',
      totalDurationSec: 300,
      perQuestionSec: 20,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'instant',
      allowSkipAndReturn: false,
      shuffleOptions: true,
    },
  },
  {
    mode: 'formal-negative',
    title: 'شبیه‌ساز رسمی با نمره منفی',
    shortTitle: 'نمره منفی',
    summary: 'مانند آزمون‌های رسمی: هر سه پاسخ غلط یک پاسخ درست را خنثی می‌کند و امکان سفید گذاشتن فعال است.',
    rulesLine: 'نمره منفی (۳ غلط = ۱ درست) · پاسخنامه آزاد · درصد خالص',
    defaults: {
      questionCount: 20,
      categories: [],
      minDifficulty: 2,
      maxDifficulty: 10,
      timingMode: 'total',
      totalDurationSec: 900,
      perQuestionSec: 45,
      negativeMarking: true,
      lives: 3,
      feedbackMode: 'end',
      allowSkipAndReturn: true,
      shuffleOptions: true,
    },
  },
  {
    mode: 'survival',
    title: 'چالش بقا (۳ جان)',
    shortTitle: 'بقا',
    summary: 'با سه جان شروع کنید؛ هر پاسخ غلط یا پایان زمان یک جان می‌کاهد و هدف ثبت بیشترین رکورد است.',
    rulesLine: '۳ جان · پاسخ فوری · پایان با اتمام جان‌ها',
    defaults: {
      questionCount: 30,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'per-question',
      totalDurationSec: 600,
      perQuestionSec: 25,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'instant',
      allowSkipAndReturn: false,
      shuffleOptions: true,
    },
  },
  {
    mode: 'adaptive-ladder',
    title: 'آزمون تطبیقی (پله‌ای)',
    shortTitle: 'تطبیقی',
    summary: 'سختی هر سوال بر اساس پاسخ قبلی شما تغییر می‌کند؛ درست یعنی یک پله سخت‌تر، غلط یعنی ساده‌تر.',
    rulesLine: 'تنظیم زنده سطح ۱ تا ۱۰ · سنجش توان واقعی',
    defaults: {
      questionCount: 12,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'per-question',
      totalDurationSec: 600,
      perQuestionSec: 35,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'instant',
      allowSkipAndReturn: false,
      shuffleOptions: true,
    },
  },
  {
    mode: 'weakness-review',
    title: 'آزمون تقویتی اشتباهات',
    shortTitle: 'تقویتی',
    summary: 'سوالات اشتباه‌شده، دیده‌نشده و نیازمند مرور در سابقه پروفایل فعلی شما را در اولویت قرار می‌دهد.',
    rulesLine: 'اولویت با نقاط ضعف · اختصاصی هر کاربر · بدون زمان یا زمان‌دار',
    defaults: {
      questionCount: 15,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'untimed',
      totalDurationSec: 600,
      perQuestionSec: 30,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'instant',
      allowSkipAndReturn: true,
      shuffleOptions: true,
    },
  },
  {
    mode: 'custom',
    title: 'آزمون سفارشی',
    shortTitle: 'سفارشی',
    summary: 'همه تنظیمات را خودتان تعیین کنید: تعداد سوال، دسته‌بندی‌ها، بازه دشواری، نوع تایمر و نمره منفی.',
    rulesLine: 'کنترل کامل پارامترها · ذخیره در کارنامه',
    defaults: {
      questionCount: 10,
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'total',
      totalDurationSec: 420,
      perQuestionSec: 25,
      negativeMarking: false,
      lives: 3,
      feedbackMode: 'end',
      allowSkipAndReturn: true,
      shuffleOptions: true,
    },
  },
];

export function getExamPreset(mode: ExamModeType): ExamPresetDefinition {
  return EXAM_PRESETS.find((p) => p.mode === mode) ?? EXAM_PRESETS[0];
}

export function buildDefaultExamConfig(mode: ExamModeType): ExamConfig {
  const preset = getExamPreset(mode);
  return {
    mode: preset.mode,
    title: preset.title,
    ...preset.defaults,
    categories: [...preset.defaults.categories],
  };
}

export interface PreparedExamQuestion {
  question: KnowledgeQuestion;
  displayOptions: [string, string, string, string];
  displayCorrectIndex: number;
  optionOrder: number[]; // maps displayIndex -> originalOptionIndex
}

export function prepareExamQuestion(
  question: KnowledgeQuestion,
  shuffleOptions: boolean
): PreparedExamQuestion {
  if (!shuffleOptions) {
    return {
      question,
      displayOptions: [...question.options] as [string, string, string, string],
      displayCorrectIndex: question.correctIndex,
      optionOrder: [0, 1, 2, 3],
    };
  }
  const shuffled = shuffleOptionsWithCorrectIndex(question.options, question.correctIndex);
  const originalIndices = shuffled.options.map((text) =>
    question.options.findIndex((orig) => orig === text)
  );
  // Handle rare duplicate option text safely via fallback mapping
  const used = new Set<number>();
  const optionOrder = originalIndices.map((idx, pos) => {
    if (idx >= 0 && !used.has(idx)) {
      used.add(idx);
      return idx;
    }
    const fallback = question.options.findIndex((_, i) => !used.has(i));
    const chosen = fallback >= 0 ? fallback : pos;
    used.add(chosen);
    return chosen;
  });

  return {
    question,
    displayOptions: shuffled.options,
    displayCorrectIndex: shuffled.correctIndex,
    optionOrder,
  };
}

export function filterEligibleExamQuestions(
  questions: KnowledgeQuestion[],
  config: Pick<ExamConfig, 'categories' | 'minDifficulty' | 'maxDifficulty' | 'sourceQuestionIds'>
): KnowledgeQuestion[] {
  const active = questions.filter((q) => !q.deletedAt);
  if (config.sourceQuestionIds && config.sourceQuestionIds.length > 0) {
    const allowed = new Set(config.sourceQuestionIds);
    return active.filter((q) => allowed.has(q.id));
  }
  const catSet = config.categories.length > 0 ? new Set(config.categories) : null;
  const lo = Math.min(config.minDifficulty, config.maxDifficulty);
  const hi = Math.max(config.minDifficulty, config.maxDifficulty);
  return active.filter((q) => {
    if (catSet && !catSet.has(q.category)) return false;
    const lvl = getDifficultyMeta(q.difficulty).level;
    return lvl >= lo && lvl <= hi;
  });
}

export function buildExamQuestionPool(
  questions: KnowledgeQuestion[],
  config: ExamConfig,
  profileHistory: ProfileAnswerHistoryEntry[]
): PreparedExamQuestion[] {
  const eligible = filterEligibleExamQuestions(questions, config);
  if (eligible.length === 0) return [];

  const targetCount =
    config.sourceQuestionIds && config.sourceQuestionIds.length > 0
      ? eligible.length
      : Math.min(config.questionCount, eligible.length);

  if (config.mode === 'weakness-review' && !config.sourceQuestionIds?.length) {
    const statsMap = buildProfileQuestionStatsMap(profileHistory);
    const wrongBucket: KnowledgeQuestion[] = [];
    const unseenBucket: KnowledgeQuestion[] = [];
    const lowAccuracyBucket: KnowledgeQuestion[] = [];
    const restBucket: KnowledgeQuestion[] = [];

    for (const q of eligible) {
      const s = statsMap.get(q.id);
      if (!s || s.totalAns === 0) {
        unseenBucket.push(q);
      } else if (!s.lastIsCorrect) {
        wrongBucket.push(q);
      } else if (s.correctAns / s.totalAns < 0.7) {
        lowAccuracyBucket.push(q);
      } else {
        restBucket.push(q);
      }
    }

    const ordered = [
      ...cryptoShuffle(wrongBucket),
      ...cryptoShuffle(lowAccuracyBucket),
      ...cryptoShuffle(unseenBucket),
      ...cryptoShuffle(restBucket),
    ];
    return ordered.slice(0, targetCount).map((q) => prepareExamQuestion(q, config.shuffleOptions));
  }

  if (config.mode === 'adaptive-ladder' && !config.sourceQuestionIds?.length) {
    // Only seed the first question near the midpoint; subsequent questions are picked dynamically
    const lo = Math.min(config.minDifficulty, config.maxDifficulty);
    const hi = Math.max(config.minDifficulty, config.maxDifficulty);
    const targetLevel = Math.round((lo + hi) / 2);
    const first = pickClosestDifficultyQuestion(eligible, new Set(), targetLevel);
    return first ? [prepareExamQuestion(first, config.shuffleOptions)] : [];
  }

  return cryptoShuffle(eligible)
    .slice(0, targetCount)
    .map((q) => prepareExamQuestion(q, config.shuffleOptions));
}

export function pickClosestDifficultyQuestion(
  eligible: KnowledgeQuestion[],
  usedIds: ReadonlySet<string>,
  targetLevel: number
): KnowledgeQuestion | null {
  const remaining = eligible.filter((q) => !usedIds.has(q.id));
  if (remaining.length === 0) return null;

  let bestDistance = Infinity;
  let candidates: KnowledgeQuestion[] = [];
  for (const q of remaining) {
    const dist = Math.abs(getDifficultyMeta(q.difficulty).level - targetLevel);
    if (dist < bestDistance) {
      bestDistance = dist;
      candidates = [q];
    } else if (dist === bestDistance) {
      candidates.push(q);
    }
  }
  return candidates[cryptoRandomInt(candidates.length)] ?? remaining[0];
}

export interface ExamScoreSummary {
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  blankCount: number;
  flaggedCount: number;
  rawAccuracyPercent: number;
  netPercent: number;
  rawPointsEarned: number;
  negativePenaltyPoints: number;
  totalPointsEarned: number;
}

export function computeExamScoreSummary(
  items: ExamItemResult[],
  totalQuestions: number,
  negativeMarking: boolean
): ExamScoreSummary {
  const safeTotal = Math.max(1, totalQuestions);
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let flaggedCount = 0;
  let rawPointsEarned = 0;
  let negativePenaltyPoints = 0;

  for (const item of items) {
    if (item.isFlagged) flaggedCount += 1;
    if (item.selectedIndex !== null) {
      answeredCount += 1;
      if (item.isCorrect) {
        correctCount += 1;
        rawPointsEarned += Math.max(0, item.pointsEarned);
      } else {
        wrongCount += 1;
        if (negativeMarking) {
          const itemPenalty =
            item.pointsEarned < 0
              ? Math.abs(item.pointsEarned)
              : calculateNegativeMarkingPenalty(item.difficulty);
          negativePenaltyPoints += itemPenalty;
        }
      }
    }
  }

  const totalPointsEarned = negativeMarking
    ? rawPointsEarned - negativePenaltyPoints
    : rawPointsEarned;

  const blankCount = Math.max(0, totalQuestions - answeredCount);
  const rawAccuracyPercent = Math.round((correctCount / safeTotal) * 1000) / 10;

  let netPercent = rawAccuracyPercent;
  if (negativeMarking) {
    const rawNet = ((3 * correctCount - wrongCount) / (3 * safeTotal)) * 100;
    netPercent = Math.round(rawNet * 10) / 10;
  }

  return {
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    blankCount,
    flaggedCount,
    rawAccuracyPercent,
    netPercent,
    rawPointsEarned,
    negativePenaltyPoints,
    totalPointsEarned,
  };
}

export interface ExamCategoryBreakdown {
  category: QuestionCategory;
  total: number;
  correct: number;
  wrong: number;
  blank: number;
  accuracyPercent: number;
}

export function computeExamCategoryBreakdown(items: ExamItemResult[]): ExamCategoryBreakdown[] {
  const map = new Map<QuestionCategory, {total: number; correct: number; wrong: number; blank: number}>();
  for (const item of items) {
    const cur = map.get(item.category) ?? {total: 0, correct: 0, wrong: 0, blank: 0};
    cur.total += 1;
    if (item.selectedIndex === null) {
      cur.blank += 1;
    } else if (item.isCorrect) {
      cur.correct += 1;
    } else {
      cur.wrong += 1;
    }
    map.set(item.category, cur);
  }
  return Array.from(map.entries())
    .map(([category, stats]) => ({
      category,
      ...stats,
      accuracyPercent: Math.round((stats.correct / Math.max(1, stats.total)) * 100),
    }))
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent);
}

export function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatDurationPersian(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) {
    return `${new Intl.NumberFormat('fa-IR').format(safe)} ثانیه`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (secs === 0) {
    return `${new Intl.NumberFormat('fa-IR').format(mins)} دقیقه`;
  }
  return `${new Intl.NumberFormat('fa-IR').format(mins)} دقیقه و ${new Intl.NumberFormat('fa-IR').format(secs)} ثانیه`;
}
