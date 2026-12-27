import React, {useDeferredValue, useEffect, useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, ExternalLink, Globe, Loader2, Save, Sparkles, X} from 'lucide-react';
import {motion} from 'motion/react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import {
  DifficultyLevel,
  KnowledgeQuestion,
  QuestionCategory,
  QuestionMedia,
} from '../types/knowledge';
import {
  buildDuplicateIndex,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
} from '../utils/deduplication';
import {DIFFICULTY_LEVELS, getDifficultyMeta} from '../utils/difficulty';
import {formatPersianNumber, sanitizeHttpUrl} from '../utils/importExport';
import {resolveApiUrl} from '../utils/apiBase';
import {sanitizeQuestionMedia} from '../utils/media';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {QuestionMediaEditor} from './QuestionMediaEditor';

interface QuestionEditorModalProps {
  question: KnowledgeQuestion;
  existingQuestions?: KnowledgeQuestion[];
  onClose: () => void;
  onSave: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
}

interface FactCheckResult {
  isCurrentCorrect: boolean;
  suggestedCorrectIndex: number;
  verdictSummary: string;
  suggestedExplanation: string;
  sourceName: string;
  sourceUrl?: string;
  groundingSources?: Array<{title: string; uri: string}>;
}

export const QuestionEditorModal: React.FC<QuestionEditorModalProps> = ({
  question,
  existingQuestions = [],
  onClose,
  onSave,
}) => {
  const isOnline = useOnlineStatus();
  const [questionText, setQuestionText] = useState(question.questionText);
  const [options, setOptions] = useState<[string, string, string, string]>([
    question.options[0],
    question.options[1],
    question.options[2],
    question.options[3],
  ]);
  const [correctIndex, setCorrectIndex] = useState<number>(question.correctIndex);
  const [category, setCategory] = useState<QuestionCategory>(question.category);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(question.difficulty);
  const [explanation, setExplanation] = useState(question.explanation);
  const [sourceName, setSourceName] = useState(question.sourceName);
  const [sourceUrl, setSourceUrl] = useState(question.sourceUrl ?? '');
  const [media, setMedia] = useState<QuestionMedia | undefined>(question.media);
  const [recalculatePast, setRecalculatePast] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [isChecking, setIsChecking] = useState(false);
  const [factCheckError, setFactCheckError] = useState<string | null>(null);
  const [factCheckResult, setFactCheckResult] = useState<FactCheckResult | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const deferredQuestionText = useDeferredValue(questionText);
  const deferredOptions = useDeferredValue(options);

  const hasInternalDuplicateOpts = useMemo(
    () => hasDuplicateInternalOptions(options),
    [options]
  );

  // Build inverted duplicate index once per question bank update instead of every keystroke
  const bankDuplicateIndex = useMemo(
    () => buildDuplicateIndex(existingQuestions),
    [existingQuestions]
  );

  const duplicateCheck = useMemo(() => {
    const trimmed = deferredQuestionText.trim();
    if (trimmed.length < 5 || existingQuestions.length === 0) return null;
    const match = findDuplicateInIndex(
      {
        id: question.id,
        questionText: trimmed,
        options: deferredOptions,
        correctIndex,
        category,
      },
      bankDuplicateIndex,
      {excludeId: question.id}
    );
    return match.kind === 'none' ? null : match;
  }, [
    deferredQuestionText,
    deferredOptions,
    correctIndex,
    category,
    bankDuplicateIndex,
    existingQuestions.length,
    question.id,
  ]);

  const isBlockedByDuplicate =
    hasInternalDuplicateOpts || duplicateCheck?.kind === 'exact';

  const handleFactCheck = async () => {
    if (!isOnline) {
      setFactCheckError('برای راستی‌آزمایی با جستجوی وب باید به اینترنت متصل باشید.');
      return;
    }
    if (questionText.trim().length < 5 || options.some((o) => o.trim().length === 0)) {
      setFactCheckError('ابتدا متن سوال و هر چهار گزینه را کامل کنید.');
      return;
    }
    setIsChecking(true);
    setFactCheckError(null);
    setFactCheckResult(null);
    try {
      const res = await fetch(resolveApiUrl('/api/questions/analyze'), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          mode: 'fact-check',
          questionText: questionText.trim(),
          options: options.map((o) => o.trim()),
          correctIndex,
          explanation: explanation.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در بررسی صحت سوال با وب.');
      }
      setFactCheckResult(data as FactCheckResult);
    } catch (err) {
      setFactCheckError(
        err instanceof Error ? err.message : 'خطا در ارتباط با سرویس راستی‌آزمایی.'
      );
    } finally {
      setIsChecking(false);
    }
  };

  const applyFactCheckSuggestion = () => {
    if (!factCheckResult) return;
    setCorrectIndex(factCheckResult.suggestedCorrectIndex);
    if (factCheckResult.suggestedExplanation) {
      setExplanation(factCheckResult.suggestedExplanation);
    }
    if (factCheckResult.sourceName) {
      setSourceName(factCheckResult.sourceName);
    }
    const cleanUrl = sanitizeHttpUrl(factCheckResult.sourceUrl);
    if (cleanUrl) {
      setSourceUrl(cleanUrl);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (questionText.trim().length < 5 || options.some((o) => o.trim().length === 0)) {
      setError('متن سوال و هر چهار گزینه باید تکمیل شوند.');
      return;
    }
    if (hasInternalDuplicateOpts) {
      setError('دو یا چند گزینه یکسان هستند؛ لطفاً چهار گزینه متفاوت وارد کنید.');
      return;
    }
    if (duplicateCheck?.kind === 'exact') {
      setError('سوال دیگری با همین متن نرمال‌شده یا بازنویسی بسیار نزدیک در بانک وجود دارد.');
      return;
    }

    const trimmedUrl = sourceUrl.trim();
    const safeUrl = sanitizeHttpUrl(trimmedUrl);
    if (trimmedUrl && !safeUrl) {
      setError('آدرس منبع باید یک نشانی اینترنتی معتبر با http:// یا https:// باشد.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave(
        {
          ...question,
          questionText: questionText.trim(),
          options: [
            options[0].trim(),
            options[1].trim(),
            options[2].trim(),
            options[3].trim(),
          ],
          correctIndex,
          category,
          difficulty,
          explanation: explanation.trim() || 'توضیح اصلاح‌شده توسط کاربر.',
          sourceName: sourceName.trim() || 'اصلاح‌شده توسط کاربر',
          sourceUrl: safeUrl,
          media: sanitizeQuestionMedia(media),
        },
        recalculatePast
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تغییرات سوال.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--surface-overlay)] backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-question-title"
    >
      <motion.div
        initial={{opacity: 0, y: 12}}
        animate={{opacity: 1, y: 0}}
        transition={{duration: 0.16}}
        data-difficulty-level={getDifficultyMeta(difficulty).level}
        className="diff-card-accent w-full max-w-2xl max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 pb-safe shadow-[var(--popover-shadow)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3
              id="edit-question-title"
              className="font-serif text-lg font-bold text-[var(--text-primary)]"
            >
              تصحیح سوال، گزینه‌ها و پاسخ صحیح
            </h3>
            {question.code && (
              <QuestionCodeBadge code={question.code} showCopyLink={true} />
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleFactCheck()}
              disabled={isChecking || !isOnline}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer"
              title="بررسی صحت پاسخ علامت‌گذاری‌شده از طریق جستجوی زنده وب"
            >
              {isChecking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isChecking ? 'در حال راستی‌آزمایی...' : 'راستی‌آزمایی با وب'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="بستن فرم ویرایش"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {factCheckError && (
          <div className="mt-4 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger-text)]">
            {factCheckError}
          </div>
        )}

        {factCheckResult && (
          <div className="mt-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                {factCheckResult.isCurrentCorrect ? (
                  <>
                    <CheckCircle2
                      className="w-4 h-4 text-[var(--success-ink)]"
                      aria-hidden="true"
                    />
                    <span className="text-[var(--success-ink)]">
                      پاسخ فعلی با منابع وب هم‌خوانی دارد
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
                    <span className="text-[var(--accent-ink)]">
                      پیشنهاد اصلاح: گزینه {formatPersianNumber(factCheckResult.suggestedCorrectIndex + 1)} («
                      {options[factCheckResult.suggestedCorrectIndex]}»)
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={applyFactCheckSuggestion}
                className="px-3 py-1 rounded-md bg-[var(--accent)] text-white font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                اعمال پیشنهاد در فرم
              </button>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              {factCheckResult.verdictSummary}
            </p>
            {factCheckResult.groundingSources && factCheckResult.groundingSources.length > 0 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                <span>منابع وب:</span>
                {factCheckResult.groundingSources.map((src, i) => {
                  const href = sanitizeHttpUrl(src.uri);
                  if (!href) return null;
                  return (
                    <a
                      key={i}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                    >
                      <span>{src.title || href}</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                دسته‌بندی موضوعی
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as QuestionCategory)}
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
              >
                {Object.values(QuestionCategory).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  سطح سختی (۱ تا ۱۰)
                </label>
                <DifficultyBadge
                  difficulty={difficulty}
                  showPoints={true}
                  showMeter={true}
                  compact={true}
                />
              </div>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
              >
                {DIFFICULTY_LEVELS.map((d) => (
                  <option key={d.level} value={d.value}>
                    {d.shortLabel} · {d.tierTitle} ({formatPersianNumber(d.basePoints)} امتیاز)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              متن سوال
            </label>
            <textarea
              rows={2}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-sm text-[var(--text-primary)] leading-relaxed"
            />
            {duplicateCheck && (
              <div
                className={`mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                  duplicateCheck.kind === 'exact'
                    ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                    : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    {duplicateCheck.kind === 'exact'
                      ? `تعارض تکراری دقیق (${formatPersianNumber(Math.round(duplicateCheck.score * 100))}٪ شباهت)`
                      : `هشدار شباهت بالا (${formatPersianNumber(Math.round(duplicateCheck.score * 100))}٪ شباهت)`}
                  </p>
                  <p className="mt-0.5 opacity-90">{duplicateCheck.reason}</p>
                  {duplicateCheck.matchedItem && (
                    <p className="mt-1 text-[11px] opacity-90">
                      سوال مشابه: «{duplicateCheck.matchedItem.questionText}»
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              گزینه‌ها (گزینه صحیح را انتخاب نمایید)
            </p>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <input
                  type="radio"
                  name="edit-correct-index"
                  checked={correctIndex === idx}
                  onChange={() => setCorrectIndex(idx)}
                  aria-label={`انتخاب گزینه ${idx + 1} به‌عنوان پاسخ صحیح`}
                  className="h-4 w-4 accent-[var(--success)] cursor-pointer"
                />
                <input
                  type="text"
                  value={opt}
                  onChange={(e) => {
                    const next = [...options] as [string, string, string, string];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  placeholder={`گزینه ${formatPersianNumber(idx + 1)}`}
                  className="flex-1 h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            ))}
            {hasInternalDuplicateOpts && (
              <p className="text-xs text-[var(--danger-text)]">
                گزینه‌های تکراری شناسایی شد؛ هر چهار گزینه باید یکتا باشند.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              توضیح پاسخ
            </label>
            <textarea
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-sm text-[var(--text-primary)] leading-relaxed"
            />
          </div>

          <QuestionMediaEditor value={media} onChange={setMedia} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                نام منبع
              </label>
              <input
                type="text"
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                آدرس منبع
              </label>
              <input
                type="url"
                dir="ltr"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          {question.answerHistory.length > 0 && (
            <label className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)] pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={recalculatePast}
                onChange={(e) => setRecalculatePast(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                بازمحاسبه وضعیت درست/نادرست پاسخ‌های قبلی این سوال بر اساس پاسخ صحیح اصلاح‌شده
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger-text)]">
              {error}
            </div>
          )}

          <div className="pt-4 border-t border-[var(--border-hairline)] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] rounded-lg hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving || isBlockedByDuplicate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isSaving ? 'در حال ذخیره...' : 'ذخیره اصلاحات'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
