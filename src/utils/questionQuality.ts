/**
 * Shared question quality gate used identically by:
 * - Server curation pipelines (rejecting bad drafts before returning them)
 * - Client legacy bank audit & cleanup tool (flagging existing weak/blank items)
 * - Manual entry & import feedback
 *
 * Pure TypeScript with zero browser/Node-only dependencies.
 */

import {normalizePersianText, toAsciiDigits} from './deduplication';

export type QualityIssueCode =
  | 'BLANK_PLACEHOLDER'
  | 'STEM_TOO_SHORT'
  | 'STEM_UNFINISHED'
  | 'RAW_HTML_OR_GARBAGE'
  | 'OPTIONS_COUNT_INVALID'
  | 'OPTION_EMPTY'
  | 'OPTIONS_DUPLICATE'
  | 'OPTIONS_IMBALANCED'
  | 'OPTION_NONSENSICAL'
  | 'CORRECT_INDEX_INVALID'
  | 'EXPLANATION_WEAK'
  | 'MATH_NON_CONCEPTUAL';

export type QualityIssueSeverity = 'error' | 'warning';

export interface QualityIssue {
  code: QualityIssueCode;
  severity: QualityIssueSeverity;
  label: string;
  message: string;
}

export interface QualityCheckInput {
  category?: string;
  questionText: string;
  options: readonly string[];
  correctIndex: number;
  explanation?: string;
  media?: {
    formulaLatex?: string;
    imageUrl?: string;
    chart?: unknown;
  };
}

export interface QualityEvaluationResult {
  isValid: boolean;
  score: number; // 0..100
  issues: QualityIssue[];
  fatalCodes: QualityIssueCode[];
  primaryGroup: 'blank' | 'math' | 'options' | 'explanation' | 'structure' | 'clean';
}

export const QUALITY_ISSUE_LABELS: Record<QualityIssueCode, string> = {
  BLANK_PLACEHOLDER: 'دارای جای‌خالی یا نشانگر ناقص',
  STEM_TOO_SHORT: 'صورت سوال بسیار کوتاه',
  STEM_UNFINISHED: 'جمله ناقص یا بریده‌شده',
  RAW_HTML_OR_GARBAGE: 'حاوی کد خام یا کاراکتر نامعتبر',
  OPTIONS_COUNT_INVALID: 'تعداد گزینه‌ها غیر از ۴ مورد',
  OPTION_EMPTY: 'وجود گزینه خالی',
  OPTIONS_DUPLICATE: 'گزینه‌های تکراری یا هم‌ارز',
  OPTIONS_IMBALANCED: 'عدم تعادل شدید طول گزینه‌ها',
  OPTION_NONSENSICAL: 'گزینه کلیشه‌ای یا بی‌معنا',
  CORRECT_INDEX_INVALID: 'پاسخ صحیح نامعتبر',
  EXPLANATION_WEAK: 'توضیح پاسخ ناکافی یا کلیشه‌ای',
  MATH_NON_CONCEPTUAL: 'سوال غیرمفهومی در بخش ریاضیات و منطق',
};

const MATH_CATEGORY_LABEL = 'ریاضیات و منطق';

// Patterns matching fill-in-the-blank markers across Persian & English questions
const BLANK_REGEXES: RegExp[] = [
  /_{2,}/,
  /_\s+_/,
  /جای\s*[\u200c\s]*خالی/i,
  /جای[\u200c\s]*خالی‌ها/i,
  /\[\s*(?:blank|جای\s*خالی|\.{2,}|…+|_+)\s*\]/i,
  /\(\s*(?:_{1,}|جای\s*خالی|\.{3,}|…+)\s*\)/i,
  /\.{4,}/,
  /…{2,}/,
  /(?:^|\s)___+(?:\s|$|[.!؟،؛:])/,
];

// Wiki raw template markers that are especially broken for Mathematics & Logic
const WIKI_CLUE_BOILERPLATE_REGEXES: RegExp[] = [
  /جای\s*خالی\s*\(\s*_+\s*\)\s*به\s*کدام/,
  /عبارت\s*دانشنامه‌ای\s*زیر\s*تعریف\s*کدام/,
  /کدام\s*عنوان\s*با\s*این\s*شرح\s*در\s*دانشنامه/,
  /در\s*حوزه\s*«[^»]+»\s*،\s*توصیف\s*زیر\s*اشاره\s*به\s*کدام/,
];

const GARBAGE_REGEXES: RegExp[] = [
  /<\s*\/?\s*(?:p|div|span|br|script|style|table|tr|td|a|img|b|i|ul|li|h[1-6])\b[^>]*>/i,
  /\[object\s+Object\]/i,
  /\bundefined\b/,
  /\bNaN\b/,
  /\{\{\s*[^}]+\s*\}\}/,
];

const BOILERPLATE_EXPLANATIONS = new Set([
  'توضیح تکمیلی برای این سوال ثبت شده است.',
  'توضیح تکمیلی ثبت شده است.',
  'ثبت‌شده توسط کاربر در بانک شخصی.',
  'ندارد',
  '-',
]);

const PLACEHOLDER_OPTION_REGEXES: RegExp[] = [
  /^(?:گزینه|option|choice)\s*[1-4۱۲۳۴a-dابجد]$/i,
  /^(?:n\/a|none|null|undefined|نامشخص|بی‌اطلاع|نمیدانم|نمی‌دانم|هیچ|---|\.\.\.)$/i,
];

const LAZY_META_OPTION_REGEXES: RegExp[] = [
  /^(?:همه|تمامی)\s*(?:موارد|گزینه‌ها|گزینهها)(?:\s*(?:درست|صحیح)\s*(?:است|اند|هستند))?$/,
  /^هیچ[\u200c\s]*کدام(?:\s*از\s*موارد)?(?:\s*(?:درست|صحیح)\s*(?:نیست|نیستند))?$/,
  /^(?:هر\s*دو\s*مورد|موارد\s*[1-4۱۲۳۴]\s*و\s*[1-4۱۲۳۴]|گزینه\s*[1-4۱۲۳۴ابجد]\s*و\s*[1-4۱۲۳۴ابجد])$/,
  /^(?:all|none)\s+of\s+the\s+above$/i,
];

export function hasBlankPlaceholder(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return BLANK_REGEXES.some((re) => re.test(text));
}

function isPurelySymbolicOrNumeric(text: string): boolean {
  const ascii = toAsciiDigits(text).trim();
  return /^[-+]?\d+(?:[.,/]\d+)?(?:\s*[%°π√xXyYzZ^×÷+\-=*]|درصد|درجه|متر|سانتی[\u200c\s]*متر|کیلومتر|گرم|کیلوگرم|ثانیه|دقیقه|ساعت|لیتر|واحد|ریال|تومان|مربع|مکعب)*$/.test(
    ascii
  );
}

function classifyPrimaryGroup(
  issues: QualityIssue[]
): QualityEvaluationResult['primaryGroup'] {
  if (issues.length === 0) return 'clean';
  const codes = new Set(issues.map((i) => i.code));
  if (codes.has('BLANK_PLACEHOLDER')) return 'blank';
  if (codes.has('MATH_NON_CONCEPTUAL')) return 'math';
  if (
    codes.has('OPTIONS_COUNT_INVALID') ||
    codes.has('OPTION_EMPTY') ||
    codes.has('OPTIONS_DUPLICATE') ||
    codes.has('OPTIONS_IMBALANCED') ||
    codes.has('OPTION_NONSENSICAL') ||
    codes.has('CORRECT_INDEX_INVALID')
  ) {
    return 'options';
  }
  if (codes.has('EXPLANATION_WEAK')) return 'explanation';
  return 'structure';
}

export function evaluateQuestionQuality(
  input: QualityCheckInput,
  options?: {strictExplanation?: boolean; strictOptionBalance?: boolean}
): QualityEvaluationResult {
  const strictExplanation = options?.strictExplanation ?? true;
  const strictOptionBalance = options?.strictOptionBalance ?? true;
  const issues: QualityIssue[] = [];
  let score = 100;

  const qText = typeof input.questionText === 'string' ? input.questionText.trim() : '';
  const rawOptions = Array.isArray(input.options)
    ? input.options.map((o) => (typeof o === 'string' ? o.trim() : String(o ?? '').trim()))
    : [];
  const explanation = typeof input.explanation === 'string' ? input.explanation.trim() : '';
  const isMath = input.category === MATH_CATEGORY_LABEL;
  const hasFormula = Boolean(input.media?.formulaLatex?.trim());

  // 1. Blank placeholders (STRICTLY disallowed everywhere)
  if (hasBlankPlaceholder(qText) || rawOptions.some((o) => hasBlankPlaceholder(o))) {
    issues.push({
      code: 'BLANK_PLACEHOLDER',
      severity: 'error',
      label: QUALITY_ISSUE_LABELS.BLANK_PLACEHOLDER,
      message:
        'سوال یا یکی از گزینه‌ها دارای جای‌خالی (___) یا نشانگر ناقص است و باید به‌صورت پرسش کامل مفهومی یا محاسباتی نوشته شود.',
    });
    score -= 45;
  }

  // 2. Raw HTML or garbage tokens
  if (
    GARBAGE_REGEXES.some((re) => re.test(qText)) ||
    rawOptions.some((o) => GARBAGE_REGEXES.some((re) => re.test(o)))
  ) {
    issues.push({
      code: 'RAW_HTML_OR_GARBAGE',
      severity: 'error',
      label: QUALITY_ISSUE_LABELS.RAW_HTML_OR_GARBAGE,
      message: 'متن سوال یا گزینه‌ها حاوی تگ HTML خام یا مقادیر نامعتبر است.',
    });
    score -= 40;
  }

  // 3. Stem length & completeness
  const minStemLen = isMath && hasFormula ? 12 : 16;
  if (qText.length < minStemLen) {
    issues.push({
      code: 'STEM_TOO_SHORT',
      severity: 'error',
      label: QUALITY_ISSUE_LABELS.STEM_TOO_SHORT,
      message: `صورت سوال بسیار کوتاه است (حداقل ${minStemLen} نویسه لازم است).`,
    });
    score -= 35;
  } else {
    const endsWithBrokenDash = /[-–—،,;:]\s*$/.test(qText);
    const hasOpeningOnlyQuote =
      (qText.match(/«/g)?.length ?? 0) > (qText.match(/»/g)?.length ?? 0);
    if (endsWithBrokenDash || hasOpeningOnlyQuote) {
      issues.push({
        code: 'STEM_UNFINISHED',
        severity: 'error',
        label: QUALITY_ISSUE_LABELS.STEM_UNFINISHED,
        message: 'متن سوال نیمه‌کاره یا بریده‌شده به نظر می‌رسد.',
      });
      score -= 25;
    }
  }

  // 4. Math & Logic specific conceptual check
  if (isMath) {
    const looksLikeWikiBoilerplate = WIKI_CLUE_BOILERPLATE_REGEXES.some((re) => re.test(qText));
    if (looksLikeWikiBoilerplate) {
      issues.push({
        code: 'MATH_NON_CONCEPTUAL',
        severity: 'error',
        label: QUALITY_ISSUE_LABELS.MATH_NON_CONCEPTUAL,
        message:
          'سوال بخش ریاضیات و منطق نباید از قالب خام دانشنامه‌ای ساخته شود؛ این بخش نیاز به مسئله واقعی عددی، هندسی، منطقی یا مفهومی دارد.',
      });
      score -= 40;
    }
  }

  // 5. Options count & empty checks
  if (rawOptions.length !== 4) {
    issues.push({
      code: 'OPTIONS_COUNT_INVALID',
      severity: 'error',
      label: QUALITY_ISSUE_LABELS.OPTIONS_COUNT_INVALID,
      message: 'هر سوال باید دقیقاً ۴ گزینه داشته باشد.',
    });
    score -= 50;
  } else {
    const hasEmpty = rawOptions.some((o) => o.length === 0);
    if (hasEmpty) {
      issues.push({
        code: 'OPTION_EMPTY',
        severity: 'error',
        label: QUALITY_ISSUE_LABELS.OPTION_EMPTY,
        message: 'یکی یا چند گزینه خالی هستند.',
      });
      score -= 45;
    } else {
      // Normalized uniqueness (catches Arabic/Persian digit & char duplicates like "۱۲" vs "12")
      const normalizedOpts = rawOptions.map((o) => normalizePersianText(o));
      if (new Set(normalizedOpts).size < 4) {
        issues.push({
          code: 'OPTIONS_DUPLICATE',
          severity: 'error',
          label: QUALITY_ISSUE_LABELS.OPTIONS_DUPLICATE,
          message: 'دو یا چند گزینه پس از یکسان‌سازی نگارشی و ارقام تکراری هستند.',
        });
        score -= 40;
      }

      // Placeholder & lazy meta options
      const hasPlaceholderOpt = rawOptions.some((o) =>
        PLACEHOLDER_OPTION_REGEXES.some((re) => re.test(o))
      );
      const hasLazyMetaOpt = rawOptions.some((o) =>
        LAZY_META_OPTION_REGEXES.some((re) => re.test(o.trim()))
      );
      if (hasPlaceholderOpt) {
        issues.push({
          code: 'OPTION_NONSENSICAL',
          severity: 'error',
          label: QUALITY_ISSUE_LABELS.OPTION_NONSENSICAL,
          message: 'یکی از گزینه‌ها مقدار نمایشی یا بی‌معنا دارد.',
        });
        score -= 35;
      } else if (hasLazyMetaOpt) {
        issues.push({
          code: 'OPTION_NONSENSICAL',
          severity: strictOptionBalance ? 'error' : 'warning',
          label: QUALITY_ISSUE_LABELS.OPTION_NONSENSICAL,
          message:
            'به‌جای گزینه‌های کلیشه‌ای مانند «همه موارد» یا «هیچ‌کدام»، ۴ گزینه مستقل و هم‌سطح طراحی کنید.',
        });
        score -= 18;
      }

      // Option balance check (avoid false positives on short numbers/units)
      const allNumeric = rawOptions.every((o) => isPurelySymbolicOrNumeric(o));
      if (!allNumeric && rawOptions.length === 4) {
        const lengths = rawOptions.map((o) => o.length);
        const minLen = Math.min(...lengths);
        const maxLen = Math.max(...lengths);
        const safeIdx =
          Number.isInteger(input.correctIndex) &&
          input.correctIndex >= 0 &&
          input.correctIndex <= 3
            ? input.correctIndex
            : 0;
        const correctLen = lengths[safeIdx];
        const distractorAvg =
          lengths.reduce((sum, l, i) => (i === safeIdx ? sum : sum + l), 0) / 3;

        const extremeSpan = maxLen >= 34 && minLen >= 1 && maxLen / minLen >= 4.5;
        const answerGiveaway =
          correctLen >= 36 && distractorAvg > 0 && correctLen / distractorAvg >= 2.6;

        if (extremeSpan || answerGiveaway) {
          issues.push({
            code: 'OPTIONS_IMBALANCED',
            severity: strictOptionBalance ? 'error' : 'warning',
            label: QUALITY_ISSUE_LABELS.OPTIONS_IMBALANCED,
            message: answerGiveaway
              ? 'طول گزینه صحیح به‌طور غیرمعمولی بسیار بلندتر از گزینه‌های دیگر است و پاسخ را لو می‌دهد.'
              : 'تفاوت طول میان کوتاه‌ترین و بلندترین گزینه بسیار زیاد است و تعادل آزمون را بر هم می‌زند.',
          });
          score -= 18;
        }
      }
    }
  }

  // 6. Correct index validity
  if (
    !Number.isInteger(input.correctIndex) ||
    input.correctIndex < 0 ||
    input.correctIndex > 3
  ) {
    issues.push({
      code: 'CORRECT_INDEX_INVALID',
      severity: 'error',
      label: QUALITY_ISSUE_LABELS.CORRECT_INDEX_INVALID,
      message: 'شماره گزینه صحیح باید عددی صحیح بین ۰ تا ۳ باشد.',
    });
    score -= 40;
  }

  // 7. Explanation quality
  const minExplanationLen = isMath ? 28 : 18;
  const isBoilerplateExp = BOILERPLATE_EXPLANATIONS.has(explanation);
  if (!explanation || isBoilerplateExp || explanation.length < minExplanationLen) {
    issues.push({
      code: 'EXPLANATION_WEAK',
      severity: strictExplanation ? 'error' : 'warning',
      label: QUALITY_ISSUE_LABELS.EXPLANATION_WEAK,
      message: isMath
        ? 'برای سوالات ریاضیات و منطق، وجود راه‌حل گام‌به‌گام و توضیح کامل الزامی است.'
        : 'توضیح آموزشی پاسخ بسیار کوتاه یا کلیشه‌ای است.',
    });
    score -= 20;
  }

  const fatalCodes = issues.filter((i) => i.severity === 'error').map((i) => i.code);
  return {
    isValid: fatalCodes.length === 0,
    score: Math.max(0, Math.min(100, score)),
    issues,
    fatalCodes,
    primaryGroup: classifyPrimaryGroup(issues),
  };
}

export interface AuditedQuestionEntry<T extends QualityCheckInput & {id: string}> {
  question: T;
  evaluation: QualityEvaluationResult;
}

export interface BankQualityAuditSummary<T extends QualityCheckInput & {id: string}> {
  totalScanned: number;
  cleanCount: number;
  flaggedCount: number;
  blankCount: number;
  mathCount: number;
  optionsCount: number;
  explanationCount: number;
  structureCount: number;
  flaggedItems: AuditedQuestionEntry<T>[];
}

export function scanBankQuality<T extends QualityCheckInput & {id: string}>(
  questions: readonly T[]
): BankQualityAuditSummary<T> {
  const flaggedItems: AuditedQuestionEntry<T>[] = [];
  let blankCount = 0;
  let mathCount = 0;
  let optionsCount = 0;
  let explanationCount = 0;
  let structureCount = 0;

  for (const question of questions) {
    const evaluation = evaluateQuestionQuality(question, {
      strictExplanation: false,
      strictOptionBalance: false,
    });
    if (evaluation.issues.length === 0) continue;

    flaggedItems.push({question, evaluation});
    const codes = new Set(evaluation.issues.map((i) => i.code));
    if (codes.has('BLANK_PLACEHOLDER')) blankCount += 1;
    if (codes.has('MATH_NON_CONCEPTUAL')) mathCount += 1;
    if (
      codes.has('OPTIONS_COUNT_INVALID') ||
      codes.has('OPTION_EMPTY') ||
      codes.has('OPTIONS_DUPLICATE') ||
      codes.has('OPTIONS_IMBALANCED') ||
      codes.has('OPTION_NONSENSICAL') ||
      codes.has('CORRECT_INDEX_INVALID')
    ) {
      optionsCount += 1;
    }
    if (codes.has('EXPLANATION_WEAK')) explanationCount += 1;
    if (
      codes.has('STEM_TOO_SHORT') ||
      codes.has('STEM_UNFINISHED') ||
      codes.has('RAW_HTML_OR_GARBAGE')
    ) {
      structureCount += 1;
    }
  }

  // Prioritize blank & broken math items first so users clean the worst issues immediately
  flaggedItems.sort((a, b) => a.evaluation.score - b.evaluation.score);

  return {
    totalScanned: questions.length,
    cleanCount: questions.length - flaggedItems.length,
    flaggedCount: flaggedItems.length,
    blankCount,
    mathCount,
    optionsCount,
    explanationCount,
    structureCount,
    flaggedItems,
  };
}
