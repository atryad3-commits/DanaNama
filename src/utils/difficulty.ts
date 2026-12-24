import {DifficultyLevel} from '../types/knowledge';

export interface DifficultyMeta {
  value: DifficultyLevel;
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
  shortLabel: string;
  tierTitle: string;
  description: string;
  basePoints: number;
}

export const DIFFICULTY_LEVELS: readonly DifficultyMeta[] = [
  {
    value: DifficultyLevel.Level1,
    level: 1,
    shortLabel: 'سطح ۱',
    tierTitle: 'بسیار ساده',
    description: 'دانستنی‌های بدیهی و بسیار رایج عمومی',
    basePoints: 10,
  },
  {
    value: DifficultyLevel.Level2,
    level: 2,
    shortLabel: 'سطح ۲',
    tierTitle: 'ساده',
    description: 'پرسش‌های پایه و شناخته‌شده برای شروع',
    basePoints: 20,
  },
  {
    value: DifficultyLevel.Level3,
    level: 3,
    shortLabel: 'سطح ۳',
    tierTitle: 'مقدماتی',
    description: 'اطلاعات عمومی پرکاربرد و کتاب‌درسی',
    basePoints: 30,
  },
  {
    value: DifficultyLevel.Level4,
    level: 4,
    shortLabel: 'سطح ۴',
    tierTitle: 'نسبتاً آسان',
    description: 'نیازمند دقت پایه و آشنایی با موضوعات عمومی',
    basePoints: 40,
  },
  {
    value: DifficultyLevel.Level5,
    level: 5,
    shortLabel: 'سطح ۵',
    tierTitle: 'متوسط',
    description: 'دانستنی‌های استاندارد تحلیلی و موضوعات میانی',
    basePoints: 50,
  },
  {
    value: DifficultyLevel.Level6,
    level: 6,
    shortLabel: 'سطح ۶',
    tierTitle: 'نسبتاً سخت',
    description: 'نیازمند یادآوری دقیق‌تر نام‌ها، تاریخ‌ها و مفاهیم',
    basePoints: 60,
  },
  {
    value: DifficultyLevel.Level7,
    level: 7,
    shortLabel: 'سطح ۷',
    tierTitle: 'سخت',
    description: 'جزئیات علمی، تاریخی یا تحلیلی عمیق‌تر',
    basePoints: 70,
  },
  {
    value: DifficultyLevel.Level8,
    level: 8,
    shortLabel: 'سطح ۸',
    tierTitle: 'بسیار سخت',
    description: 'پرسش‌های چالش‌برانگیز با نکات تخصصی',
    basePoints: 80,
  },
  {
    value: DifficultyLevel.Level9,
    level: 9,
    shortLabel: 'سطح ۹',
    tierTitle: 'تخصصی',
    description: 'اطلاعات دقیق تخصصی و جزئیات کم‌تر شنیده‌شده',
    basePoints: 90,
  },
  {
    value: DifficultyLevel.Level10,
    level: 10,
    shortLabel: 'سطح ۱۰',
    tierTitle: 'فوق‌تخصصی',
    description: 'چالش المپیادی و عالی‌ترین سطح دانش تخصصی',
    basePoints: 100,
  },
] as const;

const BY_VALUE = new Map<DifficultyLevel, DifficultyMeta>(
  DIFFICULTY_LEVELS.map((item) => [item.value, item])
);

const BY_LEVEL = new Map<number, DifficultyMeta>(
  DIFFICULTY_LEVELS.map((item) => [item.level, item])
);

const PERSIAN_DIGITS_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

function toAsciiDigits(input: string): string {
  return input.replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGITS_MAP[ch] ?? ch);
}

export function isLegacyDifficultyValue(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  return (
    trimmed === 'آسان' ||
    trimmed === 'متوسط' ||
    trimmed === 'دشوار' ||
    trimmed === 'easy' ||
    trimmed === 'medium' ||
    trimmed === 'hard'
  );
}

export function normalizeDifficultyLevel(
  raw: unknown,
  fallback: DifficultyLevel = DifficultyLevel.Level5
): DifficultyLevel {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const clamped = Math.min(10, Math.max(1, Math.round(raw)));
    return BY_LEVEL.get(clamped)?.value ?? fallback;
  }

  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  if (BY_VALUE.has(trimmed as DifficultyLevel)) {
    return trimmed as DifficultyLevel;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'آسان' || lower === 'easy') return DifficultyLevel.Level2;
  if (lower === 'متوسط' || lower === 'medium') return DifficultyLevel.Level5;
  if (lower === 'دشوار' || lower === 'سخت' || lower === 'hard') return DifficultyLevel.Level8;

  const ascii = toAsciiDigits(lower);
  const match = ascii.match(/\b(10|[1-9])\b/);
  if (match) {
    const num = Number(match[1]);
    return BY_LEVEL.get(num)?.value ?? fallback;
  }

  return fallback;
}

export function getDifficultyMeta(raw: unknown): DifficultyMeta {
  const normalized = normalizeDifficultyLevel(raw);
  return BY_VALUE.get(normalized) ?? DIFFICULTY_LEVELS[4];
}

export const STREAK_BONUS_STEP = 2;
export const MAX_STREAK_BONUS = 20;

export function calculateNegativeMarkingPenalty(difficulty: DifficultyLevel): number {
  const basePoints = getDifficultyMeta(difficulty).basePoints;
  return Math.round(basePoints / 3);
}

export function calculateDifficultyAnswerPoints(
  difficulty: DifficultyLevel,
  newStreak: number
): {basePoints: number; streakBonus: number; totalPoints: number} {
  const meta = getDifficultyMeta(difficulty);
  const streakBonus = Math.min(MAX_STREAK_BONUS, Math.max(0, (newStreak - 1) * STREAK_BONUS_STEP));
  return {
    basePoints: meta.basePoints,
    streakBonus,
    totalPoints: meta.basePoints + streakBonus,
  };
}

export function calculateAnswerScoring(
  difficulty: DifficultyLevel,
  newStreak: number,
  isCorrect: boolean,
  options?: {negativeMarking?: boolean}
): {basePoints: number; streakBonus: number; penaltyPoints: number; totalPoints: number} {
  const meta = getDifficultyMeta(difficulty);
  if (isCorrect) {
    const {basePoints, streakBonus, totalPoints} = calculateDifficultyAnswerPoints(
      difficulty,
      newStreak
    );
    return {basePoints, streakBonus, penaltyPoints: 0, totalPoints};
  }
  const penaltyPoints = options?.negativeMarking
    ? calculateNegativeMarkingPenalty(difficulty)
    : 0;
  return {
    basePoints: meta.basePoints,
    streakBonus: 0,
    penaltyPoints,
    totalPoints: penaltyPoints > 0 ? -penaltyPoints : 0,
  };
}

