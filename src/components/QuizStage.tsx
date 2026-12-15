import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Shuffle,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import {motion} from 'motion/react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import {
  AnswerRecord,
  DifficultyLevel,
  KnowledgeQuestion,
  QuestionCategory,
  QuizSelectionMode,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {computeKnowledgeAnalytics} from '../utils/analytics';
import {
  formatPersianDate,
  formatPersianNumber,
  sanitizeHttpUrl,
} from '../utils/importExport';
import {QuestionEditorModal} from './QuestionEditorModal';

interface QuizStageProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  currentQuestion: KnowledgeQuestion | null;
  selectedCategory: QuestionCategory | 'ALL';
  selectedDifficulty: DifficultyLevel | 'ALL';
  selectionMode: QuizSelectionMode;
  fallbackNotice: string | null;
  onChangeCategory: (category: QuestionCategory | 'ALL') => void;
  onChangeDifficulty: (difficulty: DifficultyLevel | 'ALL') => void;
  onChangeMode: (mode: QuizSelectionMode) => void;
  onUpdateDailyGoal: (dailyGoal: number) => Promise<void>;
  onSelectAnswer: (questionId: string, optionIndex: number) => Promise<AnswerRecord>;
  onCorrectQuestion: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
  onNextQuestion: () => void;
  onNavigateCurator: () => void;
  onOpenCommandPalette: () => void;
}

const OPTION_LABELS = ['۱', '۲', '۳', '۴'];

function makeRandomPermutation(): number[] {
  const arr = [0, 1, 2, 3];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export const QuizStage: React.FC<QuizStageProps> = ({
  questions,
  meta,
  currentQuestion,
  selectedCategory,
  selectedDifficulty,
  selectionMode,
  fallbackNotice,
  onChangeCategory,
  onChangeDifficulty,
  onChangeMode,
  onUpdateDailyGoal,
  onSelectAnswer,
  onCorrectQuestion,
  onNextQuestion,
  onNavigateCurator,
  onOpenCommandPalette,
}) => {
  const isOnline = useOnlineStatus();
  const [selectedOriginalIndex, setSelectedOriginalIndex] = useState<number | null>(null);
  const [latestResult, setLatestResult] = useState<AnswerRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(true);
  const [isEditingQuestion, setIsEditingQuestion] = useState(false);

  const [isLoadingDeepDive, setIsLoadingDeepDive] = useState(false);
  const [deepDiveNote, setDeepDiveNote] = useState<{
    deepNote: string;
    memoryTip: string;
  } | null>(null);
  const [deepDiveError, setDeepDiveError] = useState<string | null>(null);

  // Shuffle option display order freshly each time a question is presented
  const presentationKey = currentQuestion
    ? `${currentQuestion.id}:${currentQuestion.shownCount}`
    : 'none';

  const optionPermutation = useMemo(() => {
    void presentationKey;
    return makeRandomPermutation();
  }, [presentationKey]);

  useEffect(() => {
    setSelectedOriginalIndex(null);
    setLatestResult(null);
    setIsSubmitting(false);
    setDeepDiveNote(null);
    setDeepDiveError(null);
    setIsLoadingDeepDive(false);
  }, [presentationKey]);

  const handleOptionClick = async (originalIndex: number) => {
    if (!currentQuestion || selectedOriginalIndex !== null || isSubmitting) return;
    setIsSubmitting(true);
    setSelectedOriginalIndex(originalIndex);
    try {
      const record = await onSelectAnswer(currentQuestion.id, originalIndex);
      setLatestResult(record);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestDeepDive = async () => {
    if (!currentQuestion || isLoadingDeepDive) return;
    if (!isOnline) {
      setDeepDiveError('برای دریافت توضیح عمیق‌تر باید به اینترنت متصل باشید.');
      return;
    }
    setIsLoadingDeepDive(true);
    setDeepDiveError(null);
    try {
      const res = await fetch('/api/questions/analyze', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          mode: 'explain',
          questionText: currentQuestion.questionText,
          options: currentQuestion.options,
          correctIndex: currentQuestion.correctIndex,
          explanation: currentQuestion.explanation,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در دریافت توضیح تکمیلی.');
      }
      setDeepDiveNote({
        deepNote: data.deepNote || '',
        memoryTip: data.memoryTip || '',
      });
    } catch (err) {
      setDeepDiveError(
        err instanceof Error ? err.message : 'خطا در ارتباط با سرویس توضیح تکمیلی.'
      );
    } finally {
      setIsLoadingDeepDive(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        isEditingQuestion ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (selectedOriginalIndex === null && ['1', '2', '3', '4'].includes(e.key)) {
        const displayIdx = Number(e.key) - 1;
        const originalIdx = optionPermutation[displayIdx];
        if (originalIdx !== undefined) {
          void handleOptionClick(originalIdx);
        }
      } else if (selectedOriginalIndex !== null && e.key === 'Enter') {
        e.preventDefault();
        onNextQuestion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const analytics = useMemo(
    () => computeKnowledgeAnalytics(questions, meta),
    [questions, meta]
  );

  const accuracy =
    meta.totalAnswered > 0 ? Math.round((meta.totalCorrect / meta.totalAnswered) * 100) : 0;

  const unseenCount = questions.filter((q) => q.shownCount === 0).length;

  const priorHistory = currentQuestion
    ? latestResult
      ? currentQuestion.answerHistory.filter((h) => h.id !== latestResult.id)
      : currentQuestion.answerHistory
    : [];

  const safeSourceUrl = currentQuestion ? sanitizeHttpUrl(currentQuestion.sourceUrl) : undefined;

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-8">
      {/* Workspace Filter & Selection Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#E5E0D5]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE7] rounded-lg border border-[#E5E0D5]">
            <button
              type="button"
              onClick={() => onChangeMode(QuizSelectionMode.Random)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectionMode === QuizSelectionMode.Random
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>کاملاً تصادفی</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode(QuizSelectionMode.UnseenFirst)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectionMode === QuizSelectionMode.UnseenFirst
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>جدیدها در اولویت</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode(QuizSelectionMode.SmartReview)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectionMode === QuizSelectionMode.SmartReview
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>مرور هوشمند</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode(QuizSelectionMode.ReviewMistakes)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectionMode === QuizSelectionMode.ReviewMistakes
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>مرور اشتباهات</span>
            </button>
          </div>

          <select
            aria-label="فیلتر دسته‌بندی سوال"
            value={selectedCategory}
            onChange={(e) => onChangeCategory(e.target.value as QuestionCategory | 'ALL')}
            className="h-9 rounded-lg border border-[#E5E0D5] bg-white px-3 text-xs font-medium text-[#1C1917] focus-visible:outline-2 focus-visible:outline-[#1E3A8A] cursor-pointer"
          >
            <option value="ALL">همه دسته‌بندی‌ها ({formatPersianNumber(questions.length)})</option>
            {Object.values(QuestionCategory).map((cat) => {
              const count = questions.filter((q) => q.category === cat).length;
              return (
                <option key={cat} value={cat}>
                  {cat} ({formatPersianNumber(count)})
                </option>
              );
            })}
          </select>

          <select
            aria-label="فیلتر سطح سختی سوال"
            value={selectedDifficulty}
            onChange={(e) => onChangeDifficulty(e.target.value as DifficultyLevel | 'ALL')}
            className="h-9 rounded-lg border border-[#E5E0D5] bg-white px-3 text-xs font-medium text-[#1C1917] focus-visible:outline-2 focus-visible:outline-[#1E3A8A] cursor-pointer"
          >
            <option value="ALL">همه سطوح سختی</option>
            {Object.values(DifficultyLevel).map((diff) => {
              const count = questions.filter((q) => q.difficulty === diff).length;
              return (
                <option key={diff} value={diff}>
                  سطح {diff} ({formatPersianNumber(count)})
                </option>
              );
            })}
          </select>
        </div>

        <button
          type="button"
          onClick={onNextQuestion}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#1E3A8A] bg-white border border-[#E5E0D5] rounded-lg hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>سوال تصادفی دیگر</span>
        </button>
      </div>

      {fallbackNotice && (
        <div className="mt-4 rounded-lg border border-[#E5E0D5] bg-[#F3EFE7] px-4 py-2.5 text-xs text-[#57534E]">
          {fallbackNotice}
        </div>
      )}

      {/* Two-Column Encyclopedic Workspace */}
      <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Question Stage */}
        <section className="lg:col-span-8">
          {!currentQuestion ? (
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-10 text-center">
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                با فیلترهای فعلی سوالی یافت نشد
              </h2>
              <p className="mt-2 text-sm text-[#57534E]">
                فیلتر دسته‌بندی یا سطح سختی را تغییر دهید یا از بخش ارتقای بانک، سوالات جدید اضافه کنید.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onChangeCategory('ALL');
                    onChangeDifficulty('ALL');
                  }}
                  className="px-4 py-2 text-xs font-medium text-[#1C1917] bg-[#F3EFE7] rounded-lg hover:bg-[#E5E0D5] transition-colors cursor-pointer"
                >
                  نمایش همه سوالات
                </button>
                <button
                  type="button"
                  onClick={onNavigateCurator}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A8A] rounded-lg hover:bg-[#172E6E] transition-colors cursor-pointer"
                >
                  افزودن یا گردآوری سوال
                </button>
              </div>
            </div>
          ) : (
            <motion.article
              key={presentationKey}
              initial={{opacity: 0, y: 6}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.16}}
              className="rounded-xl border border-[#E5E0D5] bg-white p-6 md:p-8"
            >
              {/* Unboxed Metadata Header + Correction Trigger */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#57534E] pb-5 border-b border-[#E5E0D5]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#1E3A8A]">{currentQuestion.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>سطح {currentQuestion.difficulty}</span>
                  <span aria-hidden="true">·</span>
                  <span>منبع: {currentQuestion.sourceName}</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="tabular-nums font-medium text-[#1C1917]">
                    تعداد نمایش: {formatPersianNumber(currentQuestion.shownCount)} بار
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingQuestion(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#57534E] hover:text-[#1E3A8A] transition-colors cursor-pointer whitespace-nowrap"
                    title="تصحیح سوال یا گزینه صحیح"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تصحیح سوال/پاسخ</span>
                  </button>
                </div>
              </div>

              {/* Question Headline */}
              <h1 className="mt-6 font-serif text-xl md:text-2xl font-semibold leading-[1.75] text-[#1C1917] [text-wrap:balance] whitespace-pre-line">
                {currentQuestion.questionText}
              </h1>

              {/* Shuffled 4-Option Group */}
              <div className="mt-7 space-y-3" role="radiogroup" aria-label="گزینه‌های پاسخ">
                {optionPermutation.map((originalIdx, displayIdx) => {
                  const optText = currentQuestion.options[originalIdx];
                  const isAnswered = selectedOriginalIndex !== null;
                  const isCorrectOption = originalIdx === currentQuestion.correctIndex;
                  const isUserPick = originalIdx === selectedOriginalIndex;

                  let containerClasses =
                    'border-[#E5E0D5] bg-[#FBF9F5] hover:border-[#1E3A8A]/50 hover:bg-[#F3EFE7]/70 text-[#1C1917]';
                  let badgeClasses = 'bg-white border-[#E5E0D5] text-[#57534E]';

                  if (isAnswered) {
                    if (isCorrectOption) {
                      containerClasses = 'border-[#15803D] bg-[#F0FDF4] text-[#14532D]';
                      badgeClasses = 'bg-[#15803D] border-[#15803D] text-white';
                    } else if (isUserPick) {
                      containerClasses = 'border-[#B91C1C] bg-[#FEF2F2] text-[#7F1D1D]';
                      badgeClasses = 'bg-[#B91C1C] border-[#B91C1C] text-white';
                    } else {
                      containerClasses = 'border-[#E5E0D5] bg-white text-[#78716C] opacity-75';
                    }
                  }

                  return (
                    <button
                      key={`${currentQuestion.id}_${originalIdx}`}
                      type="button"
                      disabled={isAnswered || isSubmitting}
                      onClick={() => handleOptionClick(originalIdx)}
                      className={`w-full flex items-center justify-between gap-4 rounded-lg border px-4 py-3.5 text-right transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                        isAnswered ? 'cursor-default' : 'cursor-pointer'
                      } ${containerClasses}`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border text-xs font-medium tabular-nums transition-colors ${badgeClasses}`}
                        >
                          {OPTION_LABELS[displayIdx]}
                        </span>
                        <span className="text-sm md:text-[15px] font-medium leading-relaxed">
                          {optText}
                        </span>
                      </div>

                      {isAnswered && isCorrectOption && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] shrink-0 whitespace-nowrap">
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          <span>پاسخ صحیح</span>
                        </span>
                      )}
                      {isAnswered && !isCorrectOption && isUserPick && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C] shrink-0 whitespace-nowrap">
                          <XCircle className="w-4 h-4" aria-hidden="true" />
                          <span>انتخاب شما</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Immediate Result & Encyclopedic Explanation */}
              {latestResult && (
                <motion.div
                  initial={{opacity: 0, y: 4}}
                  animate={{opacity: 1, y: 0}}
                  transition={{duration: 0.14}}
                  className="mt-7 pt-6 border-t border-[#E5E0D5]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {selectedOriginalIndex === currentQuestion.correctIndex ? (
                        <CheckCircle2 className="w-5 h-5 text-[#15803D]" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-5 h-5 text-[#B91C1C]" aria-hidden="true" />
                      )}
                      <span
                        className={`text-sm font-bold ${
                          selectedOriginalIndex === currentQuestion.correctIndex
                            ? 'text-[#15803D]'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        {selectedOriginalIndex === currentQuestion.correctIndex
                          ? `آفرین! پاسخ درست بود (+${formatPersianNumber(latestResult.pointsEarned)} امتیاز)`
                          : 'پاسخ نادرست بود — گزینه صحیح مشخص شده است'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRequestDeepDive()}
                        disabled={isLoadingDeepDive}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1E3A8A] bg-[#FBF9F5] border border-[#E5E0D5] rounded-lg hover:bg-[#F3EFE7] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isLoadingDeepDive ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>توضیح عمیق‌تر</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingQuestion(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#44403C] bg-[#F3EFE7] rounded-lg hover:bg-[#E5E0D5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>تصحیح پاسخ</span>
                      </button>
                      <button
                        type="button"
                        onClick={onNextQuestion}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A8A] rounded-lg hover:bg-[#172E6E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>سوال بعدی</span>
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-3 text-sm leading-[1.85] text-[#292524]">
                    {currentQuestion.explanation}
                  </p>

                  {deepDiveError && (
                    <div className="mt-3 rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
                      {deepDiveError}
                    </div>
                  )}

                  {deepDiveNote && (
                    <div className="mt-4 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] p-4 space-y-2 text-xs leading-[1.8] text-[#1C1917]">
                      <p className="font-semibold text-[#1E3A8A]">یادداشت دانشنامه‌ای تکمیلی:</p>
                      <p className="text-[#292524]">{deepDiveNote.deepNote}</p>
                      {deepDiveNote.memoryTip && (
                        <p className="pt-2 border-t border-[#E5E0D5] text-[#44403C]">
                          <strong className="text-[#15803D]">نکته به خاطر سپردن:</strong>{' '}
                          {deepDiveNote.memoryTip}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-[#57534E]">
                    <span>منبع ثبت‌شده: {currentQuestion.sourceName}</span>
                    {currentQuestion.curatedBy && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>گردآوری: {currentQuestion.curatedBy}</span>
                      </>
                    )}
                    {safeSourceUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={safeSourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#1E3A8A] hover:underline"
                        >
                          <span>مشاهده پیوند منبع</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </>
                    )}
                  </div>
                </motion.div>
              )}

              {/* Per-Question Exposure & Previous Answers History */}
              <div className="mt-7 pt-5 border-t border-[#E5E0D5]">
                <button
                  type="button"
                  onClick={() => setHistoryExpanded((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 text-xs font-medium text-[#44403C] hover:text-[#1C1917] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-[#57534E]" aria-hidden="true" />
                    <span>
                      سابقه مواجهه و پاسخ‌های قبلی شما به این سوال (
                      <span className="tabular-nums">
                        {formatPersianNumber(priorHistory.length)}
                      </span>{' '}
                      پاسخ پیشین)
                    </span>
                  </div>
                  {historyExpanded ? (
                    <ChevronUp className="w-4 h-4 text-[#57534E]" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#57534E]" aria-hidden="true" />
                  )}
                </button>

                {historyExpanded && (
                  <div className="mt-3">
                    {priorHistory.length === 0 ? (
                      <p className="text-xs text-[#78716C] leading-relaxed">
                        تا پیش از این نوبت، پاسخی برای این سوال در دیتابیس ثبت نشده بود.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-right text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-[#E5E0D5] text-[#78716C]">
                              <th className="py-2 font-medium">نوبت</th>
                              <th className="py-2 font-medium">تاریخ و زمان</th>
                              <th className="py-2 font-medium">پاسخ شما در آن نوبت</th>
                              <th className="py-2 font-medium">نتیجه</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F3EFE7]">
                            {priorHistory.map((item, idx) => (
                              <tr key={item.id} className="text-[#292524]">
                                <td className="py-2 tabular-nums text-[#78716C]">
                                  {formatPersianNumber(priorHistory.length - idx)}
                                </td>
                                <td className="py-2 tabular-nums whitespace-nowrap">
                                  {formatPersianDate(item.answeredAt)}
                                </td>
                                <td className="py-2">
                                  {currentQuestion.options[item.selectedIndex] ?? '—'}
                                </td>
                                <td className="py-2 whitespace-nowrap">
                                  {item.isCorrect ? (
                                    <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>درست</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 font-medium text-[#B91C1C]">
                                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>نادرست</span>
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.article>
          )}
        </section>

        {/* Margin Summary & Live Progress Sidebar */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-6">
            <h2 className="font-serif text-base font-bold text-[#1C1917] pb-3 border-b border-[#E5E0D5]">
              کارنامه دائمی شما
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs text-[#78716C]">امتیاز کل</dt>
                <dd className="mt-1 text-2xl font-bold text-[#1E3A8A] tabular-nums">
                  {formatPersianNumber(meta.totalScore)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C]">دقت پاسخ‌گویی</dt>
                <dd className="mt-1 text-2xl font-bold text-[#1C1917] tabular-nums">
                  {formatPersianNumber(accuracy)}٪
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C]">زنجیره صحیح فعلی</dt>
                <dd className="mt-1 text-lg font-semibold text-[#15803D] tabular-nums">
                  {formatPersianNumber(meta.currentStreak)}
                  <span className="text-xs font-normal text-[#78716C] mr-1">
                    (رکورد: {formatPersianNumber(meta.bestStreak)})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C]">مجموع پاسخ‌ها</dt>
                <dd className="mt-1 text-lg font-semibold text-[#1C1917] tabular-nums">
                  {formatPersianNumber(meta.totalAnswered)}
                </dd>
              </div>
            </dl>

            {/* Daily Goal Progress */}
            <div className="mt-5 pt-4 border-t border-[#E5E0D5] space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#1C1917]">
                  <Target className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                  <span>هدف روزانه</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums font-semibold text-[#1C1917]">
                    {formatPersianNumber(analytics.todayAnswered)} /{' '}
                    {formatPersianNumber(analytics.dailyGoal)}
                  </span>
                  <select
                    aria-label="تنظیم هدف روزانه"
                    value={analytics.dailyGoal}
                    onChange={(e) => void onUpdateDailyGoal(Number(e.target.value))}
                    className="h-6 rounded border border-[#E5E0D5] bg-[#FBF9F5] px-1.5 text-[11px] text-[#44403C] cursor-pointer"
                  >
                    <option value={5}>۵</option>
                    <option value={10}>۱۰</option>
                    <option value={15}>۱۵</option>
                    <option value={25}>۲۵</option>
                    <option value={40}>۴۰</option>
                  </select>
                </div>
              </div>
              <div className="h-2 w-full rounded-md bg-[#F3EFE7] overflow-hidden">
                <div
                  className={`h-full rounded-md transition-all duration-200 ${
                    analytics.dailyGoalPercent >= 100 ? 'bg-[#15803D]' : 'bg-[#1E3A8A]'
                  }`}
                  style={{width: `${analytics.dailyGoalPercent}%`}}
                />
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#E5E0D5] space-y-2 text-xs text-[#57534E]">
              <div className="flex items-center justify-between">
                <span>کل سوالات موجود در دیتابیس</span>
                <span className="font-semibold text-[#1C1917] tabular-nums">
                  {formatPersianNumber(questions.length)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>سوالات دیده‌نشده</span>
                <span className="font-semibold text-[#1C1917] tabular-nums">
                  {formatPersianNumber(unseenCount)}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-[#F3EFE7]/70 p-5 text-xs leading-relaxed text-[#57534E] space-y-3">
            <div>
              <p className="font-semibold text-[#1C1917]">میانبرهای صفحه کلید</p>
              <p className="mt-1.5">
                کلیدهای <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-[#E5E0D5]">1</span> تا{' '}
                <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-[#E5E0D5]">4</span> برای انتخاب گزینه و{' '}
                <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-[#E5E0D5]">Enter</span> برای رفتن به سوال بعدی.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="w-full flex items-center justify-between gap-2 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#FBF9F5] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span>جستجوی سریع سوال یا موضوع</span>
              </span>
              <span className="font-mono text-[11px] text-[#78716C]" dir="ltr">
                Ctrl+K
              </span>
            </button>
          </div>
        </aside>
      </div>

      {isEditingQuestion && currentQuestion && (
        <QuestionEditorModal
          question={currentQuestion}
          onClose={() => setIsEditingQuestion(false)}
          onSave={onCorrectQuestion}
        />
      )}
    </div>
  );
};
