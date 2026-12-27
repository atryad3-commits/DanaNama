import React, {useMemo, useState} from 'react';
import {Printer, Shuffle} from 'lucide-react';
import {
  DifficultyLevel,
  ExamSessionRecord,
  KnowledgeQuestion,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  StudyCollectionRecord,
  BookmarkRecord,
} from '../types/knowledge';
import {DIFFICULTY_LEVELS, normalizeDifficultyLevel} from '../utils/difficulty';
import {formatPersianNumber} from '../utils/importExport';
import {cryptoShuffle} from '../utils/random';
import {BRAND_NAME, BRAND_SUBTITLE, BrandLogoMark} from './BrandLogo';
import {PageHeader} from './PageHeader';

const OPTION_LETTERS = ['الف', 'ب', 'ج', 'د'];

type PrintSourceType = 'filter' | 'collection' | 'weak' | 'exam' | 'fixed';

interface PrintableExamViewProps {
  questions: KnowledgeQuestion[];
  profileHistory: ProfileAnswerHistoryEntry[];
  examSessions: ExamSessionRecord[];
  studyCollections: StudyCollectionRecord[];
  bookmarks: BookmarkRecord[];
  initialQuestionIds?: string[] | null;
  initialTitle?: string;
}

export const PrintableExamView: React.FC<PrintableExamViewProps> = ({
  questions,
  profileHistory,
  examSessions,
  studyCollections,
  bookmarks,
  initialQuestionIds,
  initialTitle,
}) => {
  const [sourceType, setSourceType] = useState<PrintSourceType>(
    initialQuestionIds && initialQuestionIds.length > 0 ? 'fixed' : 'filter'
  );
  const [examTitle, setExamTitle] = useState(
    initialTitle?.trim() || 'برگه آزمون اطلاعات عمومی دانانما'
  );
  const [institution, setInstitution] = useState('');
  const [durationLabel, setDurationLabel] = useState('۳۰ دقیقه');
  const [category, setCategory] = useState<QuestionCategory | 'ALL'>('ALL');
  const [difficulty, setDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [count, setCount] = useState(20);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('');
  const [selectedExamId, setSelectedExamId] = useState<string>(examSessions[0]?.id ?? '');

  const [columns, setColumns] = useState<1 | 2>(1);
  const [showCodes, setShowCodes] = useState(true);
  const [showAnswerKey, setShowAnswerKey] = useState(true);
  const [showExplanations, setShowExplanations] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [shuffleNonce, setShuffleNonce] = useState(0);

  const activeQuestions = useMemo(() => questions.filter((q) => !q.deletedAt), [questions]);
  const questionMap = useMemo(() => {
    const map = new Map<string, KnowledgeQuestion>();
    for (const q of activeQuestions) map.set(q.id, q);
    return map;
  }, [activeQuestions]);

  const activeCollections = useMemo(
    () => studyCollections.filter((c) => !c.deletedAt),
    [studyCollections]
  );

  const basePool = useMemo<KnowledgeQuestion[]>(() => {
    if (sourceType === 'fixed' && initialQuestionIds?.length) {
      return initialQuestionIds
        .map((id) => questionMap.get(id))
        .filter((q): q is KnowledgeQuestion => Boolean(q));
    }
    if (sourceType === 'collection' && selectedCollectionId) {
      const ids = bookmarks
        .filter((b) => !b.deletedAt && b.collectionIds.includes(selectedCollectionId))
        .map((b) => b.questionId);
      return ids
        .map((id) => questionMap.get(id))
        .filter((q): q is KnowledgeQuestion => Boolean(q));
    }
    if (sourceType === 'exam' && selectedExamId) {
      const exam = examSessions.find((s) => s.id === selectedExamId);
      if (exam) {
        return exam.items
          .map((item) => questionMap.get(item.questionId))
          .filter((q): q is KnowledgeQuestion => Boolean(q));
      }
    }
    if (sourceType === 'weak') {
      const wrongCountMap = new Map<string, number>();
      for (const h of profileHistory) {
        if (!h.isCorrect) {
          wrongCountMap.set(h.questionId, (wrongCountMap.get(h.questionId) ?? 0) + 1);
        }
      }
      return Array.from(wrongCountMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => questionMap.get(id))
        .filter((q): q is KnowledgeQuestion => Boolean(q));
    }
    return activeQuestions.filter(
      (q) =>
        (category === 'ALL' || q.category === category) &&
        (difficulty === 'ALL' || normalizeDifficultyLevel(q.difficulty) === difficulty)
    );
  }, [
    sourceType,
    initialQuestionIds,
    selectedCollectionId,
    selectedExamId,
    bookmarks,
    examSessions,
    profileHistory,
    activeQuestions,
    category,
    difficulty,
    questionMap,
  ]);

  const preparedItems = useMemo(() => {
    void shuffleNonce;
    const pool =
      sourceType === 'filter' || sourceType === 'weak'
        ? cryptoShuffle(basePool).slice(0, Math.max(1, Math.min(100, count)))
        : basePool.slice(0, Math.max(1, Math.min(100, count)));

    return pool.map((q) => {
      const order = shuffleOptions ? cryptoShuffle([0, 1, 2, 3]) : [0, 1, 2, 3];
      const options = order.map((idx) => q.options[idx]);
      const correctDisplayIdx = Math.max(0, order.indexOf(q.correctIndex));
      return {question: q, options, correctDisplayIdx};
    });
  }, [basePool, count, shuffleOptions, shuffleNonce, sourceType]);

  const todayFormatted = useMemo(
    () =>
      new Intl.DateTimeFormat('fa-IR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(new Date()),
    []
  );

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
      {/* Controls (hidden when printing) */}
      <div className="print:hidden space-y-6">
        <PageHeader
          title="برگه آزمون چاپی (A4)"
          description="تنظیم سوالات، چیدمان دوستونه، کلید پاسخنامه و چاپ یا ذخیره به‌صورت PDF."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShuffleNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>بُر زدن دوباره</span>
              </button>
              <button
                type="button"
                disabled={preparedItems.length === 0}
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>چاپ / ذخیره PDF</span>
              </button>
            </div>
          }
        />

        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="lg:col-span-2 space-y-1">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              عنوان برگه آزمون
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              نام مجموعه / آموزشگاه (اختیاری)
            </label>
            <input
              type="text"
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              placeholder="مثلاً گروه مطالعاتی"
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              مدت‌زمان درج‌شده
            </label>
            <input
              type="text"
              value={durationLabel}
              onChange={(e) => setDurationLabel(e.target.value)}
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              منبع سوالات
            </label>
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as PrintSourceType)}
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="filter">فیلتر موضوعی و سطح</option>
              <option value="weak">سوالات غلط‌زده (نقاط ضعف)</option>
              <option value="collection">مجموعه نشانک‌ها</option>
              <option value="exam">کارنامه آزمون قبلی</option>
              {initialQuestionIds && initialQuestionIds.length > 0 && (
                <option value="fixed">لیست انتخاب‌شده فعلی</option>
              )}
            </select>
          </div>

          {sourceType === 'filter' && (
            <>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  دسته‌بندی
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as QuestionCategory | 'ALL')}
                  className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="ALL">همه دسته‌ها</option>
                  {Object.values(QuestionCategory).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  سطح سختی
                </label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as DifficultyLevel | 'ALL')}
                  className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="ALL">همه سطوح</option>
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {sourceType === 'collection' && (
            <div className="lg:col-span-2 space-y-1">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                انتخاب مجموعه
              </label>
              <select
                value={selectedCollectionId}
                onChange={(e) => setSelectedCollectionId(e.target.value)}
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                <option value="">یک مجموعه انتخاب کنید...</option>
                {activeCollections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sourceType === 'exam' && (
            <div className="lg:col-span-2 space-y-1">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                انتخاب کارنامه
              </label>
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                <option value="">یک کارنامه انتخاب کنید...</option>
                {examSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({formatPersianNumber(s.totalQuestions)} سوال)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              تعداد سوال ({formatPersianNumber(basePool.length)} موجود)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] tabular-nums"
            />
          </div>

          <div className="lg:col-span-4 pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center gap-2">
              <span>چیدمان:</span>
              <button
                type="button"
                onClick={() => setColumns(1)}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  columns === 1
                    ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)]'
                }`}
              >
                تک‌ستونه
              </button>
              <button
                type="button"
                onClick={() => setColumns(2)}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  columns === 2
                    ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)]'
                }`}
              >
                دوستونه
              </button>
            </div>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showCodes}
                onChange={(e) => setShowCodes(e.target.checked)}
              />
              <span>درج کد DN</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
              />
              <span>درهم‌ریزی گزینه‌ها</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showAnswerKey}
                onChange={(e) => setShowAnswerKey(e.target.checked)}
              />
              <span>کلید پاسخنامه</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showExplanations}
                onChange={(e) => setShowExplanations(e.target.checked)}
              />
              <span>پاسخنامه تشریحی</span>
            </label>
          </div>
        </section>
      </div>

      {/* Printable A4 Sheet Preview */}
      <article className="print-sheet mx-auto max-w-[210mm] rounded-xl border border-[var(--border-hairline)] bg-white text-slate-900 p-4 sm:p-8 lg:p-10 shadow-[var(--card-shadow)] space-y-5 sm:space-y-6">
        <header className="border-b-2 border-slate-800 pb-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <BrandLogoMark variant="print" className="w-11 h-11 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-600 mb-0.5">
                  {institution.trim() || `${BRAND_NAME} · ${BRAND_SUBTITLE}`}
                </p>
                <h1 className="font-serif text-lg sm:text-xl font-bold text-slate-900">{examTitle}</h1>
              </div>
            </div>
            <div className="text-xs text-slate-700 space-y-0.5 text-right sm:text-left tabular-nums shrink-0">
              <p>تاریخ: {todayFormatted}</p>
              <p>تعداد سوال: {formatPersianNumber(preparedItems.length)}</p>
              {durationLabel.trim() && <p>زمان پیشنهادی: {durationLabel}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-2 text-xs text-slate-700">
            <div className="border-b border-dotted border-slate-400 pb-1">
              نام و نام خانوادگی:
            </div>
            <div className="border-b border-dotted border-slate-400 pb-1">شماره / کد:</div>
            <div className="border-b border-dotted border-slate-400 pb-1">نمره / امتیاز:</div>
          </div>
        </header>

        {preparedItems.length === 0 ? (
          <p className="text-center text-sm text-slate-500 py-10">
            با تنظیمات انتخاب‌شده سوالی یافت نشد.
          </p>
        ) : (
          <ol
            className={`space-y-5 ${
              columns === 2 ? 'md:columns-2 md:gap-8 print:columns-2 print:gap-8' : ''
            }`}
          >
            {preparedItems.map(({question, options}, idx) => (
              <li
                key={question.id}
                className="break-inside-avoid border-b border-slate-200 pb-4 space-y-2 text-[13px] leading-6"
              >
                <div className="flex items-start gap-2 font-semibold text-slate-900">
                  <span className="tabular-nums shrink-0">{formatPersianNumber(idx + 1)}.</span>
                  <span>
                    {question.questionText}
                    {showCodes && question.code ? (
                      <span
                        dir="ltr"
                        className="mr-2 font-mono text-[10px] font-normal text-slate-500"
                      >
                        [{question.code}]
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pr-5 text-[12px] text-slate-800">
                  {options.map((opt, optIdx) => (
                    <div key={optIdx} className="flex items-start gap-1.5">
                      <span className="font-semibold shrink-0">{OPTION_LETTERS[optIdx]})</span>
                      <span>{opt}</span>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        )}

        {/* Answer Key Page */}
        {preparedItems.length > 0 && showAnswerKey && (
          <section className="print-page-break pt-6 border-t-2 border-slate-800 space-y-4">
            <h2 className="font-serif text-base font-bold text-slate-900">
              کلید پاسخنامه — {examTitle}
            </h2>
            <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-8 gap-2 text-xs">
              {preparedItems.map(({question, correctDisplayIdx}, idx) => (
                <div
                  key={`key-${question.id}`}
                  className="flex items-center justify-between rounded border border-slate-300 px-2 py-1 tabular-nums"
                >
                  <span className="text-slate-500">{formatPersianNumber(idx + 1)}</span>
                  <span className="font-bold text-slate-900">
                    {OPTION_LETTERS[correctDisplayIdx]}
                  </span>
                </div>
              ))}
            </div>

            {showExplanations && (
              <div className="pt-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-800">پاسخنامه تشریحی</h3>
                <ol className="space-y-2 text-[12px] leading-6 text-slate-700">
                  {preparedItems.map(({question, correctDisplayIdx}, idx) => (
                    <li key={`exp-${question.id}`} className="break-inside-avoid">
                      <strong className="text-slate-900 tabular-nums">
                        {formatPersianNumber(idx + 1)}. گزینه {OPTION_LETTERS[correctDisplayIdx]}:{' '}
                      </strong>
                      {question.explanation}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        )}
      </article>
    </div>
  );
};
