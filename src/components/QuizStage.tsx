import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ExternalLink,
  History,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Pencil,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {motion} from 'motion/react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {
  AnswerRecord,
  BookmarkRecord,
  DifficultyLevel,
  KnowledgeQuestion,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  QuestionNoteRecord,
  QuizSelectionMode,
  StudyCollectionRecord,
  StudyGuideCache,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {buildProfileQuestionStatsMap, computeKnowledgeAnalytics} from '../utils/analytics';
import {
  DIFFICULTY_LEVELS,
  getDifficultyMeta,
  normalizeDifficultyLevel,
} from '../utils/difficulty';
import {
  formatPersianDate,
  formatPersianNumber,
  sanitizeHttpUrl,
} from '../utils/importExport';
import {resolveApiUrl} from '../utils/apiBase';
import {nextOptionPermutation} from '../utils/random';
import {
  getSavedSoundPreference,
  playCorrectSound,
  playWrongSound,
  saveSoundPreference,
} from '../utils/soundEffects';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {QuestionEditorModal} from './QuestionEditorModal';
import {QuestionStudyTools} from './QuestionStudyTools';
import {MathRichText, QuestionVisuals} from './QuestionVisuals';

interface QuizStageProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  profileHistory?: ProfileAnswerHistoryEntry[];
  currentQuestion: KnowledgeQuestion | null;
  presentationNonce: number;
  selectedCategories: QuestionCategory[];
  selectedDifficulty: DifficultyLevel | 'ALL';
  selectionMode: QuizSelectionMode;
  fallbackNotice: string | null;
  theme: AppTheme;
  isFocusMode: boolean;
  onToggleFocusMode: () => void;
  onExitFocusMode: () => void;
  onChangeTheme: (theme: AppTheme) => void;
  onChangeCategories: (categories: QuestionCategory[]) => void;
  onChangeDifficulty: (difficulty: DifficultyLevel | 'ALL') => void;
  onApplySelection: (
    categories: QuestionCategory[],
    difficulty: DifficultyLevel | 'ALL',
    forceRandom?: boolean
  ) => void;
  onChangeMode: (mode: QuizSelectionMode) => void;
  onUpdateDailyGoal: (dailyGoal: number) => Promise<void>;
  onSelectAnswer: (questionId: string, optionIndex: number) => Promise<AnswerRecord>;
  onCorrectQuestion: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
  onNextQuestion: () => void;
  onNavigateCurator: () => void;
  onOpenCommandPalette: () => void;
  bookmarks?: BookmarkRecord[];
  questionNotes?: QuestionNoteRecord[];
  studyCollections?: StudyCollectionRecord[];
  onToggleBookmark?: (questionId: string) => Promise<void>;
  onSetBookmarkCollections?: (questionId: string, collectionIds: string[]) => Promise<void>;
  onCreateCollection?: (name: string) => Promise<StudyCollectionRecord>;
  onSaveNote?: (questionId: string, content: string) => Promise<void>;
  onSaveStudyGuide?: (
    questionId: string,
    partial: Partial<Omit<StudyGuideCache, 'updatedAt'>>
  ) => Promise<void>;
}

type UtilityTab = 'stats' | 'history' | 'settings';

const OPTION_LABELS = ['۱', '۲', '۳', '۴'];

export const QuizStage: React.FC<QuizStageProps> = ({
  questions,
  meta,
  profileHistory,
  currentQuestion,
  presentationNonce,
  selectedCategories,
  selectedDifficulty,
  selectionMode,
  fallbackNotice,
  theme,
  isFocusMode,
  onToggleFocusMode,
  onExitFocusMode,
  onChangeTheme,
  onChangeCategories,
  onChangeDifficulty,
  onApplySelection,
  onChangeMode,
  onUpdateDailyGoal,
  onSelectAnswer,
  onCorrectQuestion,
  onNextQuestion,
  onNavigateCurator,
  onOpenCommandPalette,
  bookmarks,
  questionNotes,
  studyCollections,
  onToggleBookmark,
  onSetBookmarkCollections,
  onCreateCollection,
  onSaveNote,
  onSaveStudyGuide,
}) => {
  const isOnline = useOnlineStatus();
  const [pendingOriginalIndex, setPendingOriginalIndex] = useState<number | null>(null);
  const [selectedOriginalIndex, setSelectedOriginalIndex] = useState<number | null>(null);
  const [latestResult, setLatestResult] = useState<AnswerRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEditingQuestion, setIsEditingQuestion] = useState(false);
  const [activeUtilityTab, setActiveUtilityTab] = useState<UtilityTab>('stats');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => getSavedSoundPreference());
  const [isCategoryPickerOpen, setIsCategoryPickerOpen] = useState(false);
  const [draftCategories, setDraftCategories] = useState<QuestionCategory[]>(selectedCategories);
  const [draftDifficulty, setDraftDifficulty] = useState<DifficultyLevel | 'ALL'>(
    selectedDifficulty
  );

  const [isLoadingDeepDive, setIsLoadingDeepDive] = useState(false);
  const [deepDiveNote, setDeepDiveNote] = useState<{
    deepNote: string;
    memoryTip: string;
  } | null>(null);
  const [deepDiveError, setDeepDiveError] = useState<string | null>(null);

  const utilityDeckRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setDraftCategories(selectedCategories);
  }, [selectedCategories]);

  useEffect(() => {
    setDraftDifficulty(selectedDifficulty);
  }, [selectedDifficulty]);

  // Cryptographically shuffle option display order on every single presentation
  const presentationKey = currentQuestion
    ? `${currentQuestion.id}:${presentationNonce}`
    : 'none';

  const optionPermutation = useMemo(() => {
    void presentationKey;
    if (!currentQuestion) return [0, 1, 2, 3] as [number, number, number, number];
    return nextOptionPermutation(currentQuestion.id, currentQuestion.correctIndex);
  }, [presentationKey, currentQuestion?.id, currentQuestion?.correctIndex]);

  useEffect(() => {
    setPendingOriginalIndex(null);
    setSelectedOriginalIndex(null);
    setLatestResult(null);
    setIsSubmitting(false);
    setDeepDiveNote(null);
    setDeepDiveError(null);
    setIsLoadingDeepDive(false);
  }, [presentationKey]);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    saveSoundPreference(next);
    if (next) {
      playCorrectSound();
    }
  };

  const handleOptionSelect = (originalIndex: number) => {
    if (!currentQuestion || selectedOriginalIndex !== null || isSubmitting) return;
    setPendingOriginalIndex(originalIndex);
  };

  const handleConfirmAnswer = async () => {
    if (
      !currentQuestion ||
      pendingOriginalIndex === null ||
      selectedOriginalIndex !== null ||
      isSubmitting
    ) {
      return;
    }

    const chosenIndex = pendingOriginalIndex;
    const isCorrect = chosenIndex === currentQuestion.correctIndex;
    if (soundEnabled) {
      if (isCorrect) {
        playCorrectSound();
      } else {
        playWrongSound();
      }
    }

    setIsSubmitting(true);
    setSelectedOriginalIndex(chosenIndex);
    setPendingOriginalIndex(null);
    try {
      const record = await onSelectAnswer(currentQuestion.id, chosenIndex);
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
      const res = await fetch(resolveApiUrl('/api/questions/analyze'), {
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

  const openUtilityTab = (tab: UtilityTab) => {
    setActiveUtilityTab(tab);
    utilityDeckRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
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
      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"]'));
      if (hasOpenDialog) return;

      if (e.key === 'Escape') {
        if (selectedOriginalIndex === null && pendingOriginalIndex !== null) {
          e.preventDefault();
          setPendingOriginalIndex(null);
          return;
        }
        if (isFocusMode) {
          e.preventDefault();
          onExitFocusMode();
          return;
        }
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        onToggleFocusMode();
        return;
      }

      if (selectedOriginalIndex === null && ['1', '2', '3', '4'].includes(e.key)) {
        const displayIdx = Number(e.key) - 1;
        const originalIdx = optionPermutation[displayIdx];
        if (originalIdx !== undefined) {
          handleOptionSelect(originalIdx);
        }
      } else if (selectedOriginalIndex === null && pendingOriginalIndex !== null && e.key === 'Enter') {
        e.preventDefault();
        void handleConfirmAnswer();
      } else if (selectedOriginalIndex !== null && e.key === 'Enter') {
        e.preventDefault();
        onNextQuestion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const analytics = useMemo(
    () => computeKnowledgeAnalytics(questions, meta, profileHistory),
    [questions, meta, profileHistory]
  );

  const accuracy =
    meta.totalAnswered > 0 ? Math.round((meta.totalCorrect / meta.totalAnswered) * 100) : 0;

  const profileStatsMap = useMemo(
    () => (profileHistory ? buildProfileQuestionStatsMap(profileHistory) : null),
    [profileHistory]
  );

  const unseenCount = useMemo(
    () =>
      questions.reduce(
        (acc, q) =>
          acc + ((profileStatsMap ? (profileStatsMap.get(q.id)?.totalAns ?? 0) : q.shownCount) === 0 ? 1 : 0),
        0
      ),
    [questions, profileStatsMap]
  );

  const priorHistory = useMemo<AnswerRecord[]>(() => {
    if (!currentQuestion) return [];
    if (profileHistory) {
      const rows = profileHistory
        .filter((h) => h.questionId === currentQuestion.id)
        .map<AnswerRecord>((h) => ({
          id: h.id,
          answeredAt: h.answeredAt,
          selectedIndex: h.selectedIndex,
          correctIndex: h.correctIndex,
          isCorrect: h.isCorrect,
          pointsEarned: h.pointsEarned,
        }));
      if (latestResult) {
        return rows.filter((h) => h.answeredAt !== latestResult.answeredAt);
      }
      return rows;
    }
    return latestResult
      ? currentQuestion.answerHistory.filter((h) => h.id !== latestResult.id)
      : currentQuestion.answerHistory;
  }, [currentQuestion, profileHistory, latestResult]);

  const safeSourceUrl = currentQuestion ? sanitizeHttpUrl(currentQuestion.sourceUrl) : undefined;

  const renderThemeIcon = (id: AppTheme) => {
    if (id === 'dark') return <Moon className="w-3.5 h-3.5" aria-hidden="true" />;
    if (id === 'paper') return <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />;
    return <Sun className="w-3.5 h-3.5" aria-hidden="true" />;
  };

  const allCategories = useMemo(() => Object.values(QuestionCategory), []);

  const categoryCountMap = useMemo(() => {
    const map = new Map<QuestionCategory, number>();
    for (const c of allCategories) map.set(c, 0);
    for (const q of questions) {
      map.set(q.category, (map.get(q.category) ?? 0) + 1);
    }
    return map;
  }, [questions, allCategories]);

  const draftMatchingCount = useMemo(() => {
    const catSet = draftCategories.length > 0 ? new Set(draftCategories) : null;
    return questions.filter(
      (q) =>
        (!catSet || catSet.has(q.category)) &&
        (draftDifficulty === 'ALL' || normalizeDifficultyLevel(q.difficulty) === draftDifficulty)
    ).length;
  }, [questions, draftCategories, draftDifficulty]);

  const toggleDraftCategory = (cat: QuestionCategory) => {
    setDraftCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const toggleActiveCategoryImmediate = (cat: QuestionCategory) => {
    const next = selectedCategories.includes(cat)
      ? selectedCategories.filter((item) => item !== cat)
      : [...selectedCategories, cat];
    onChangeCategories(next);
  };

  const activeCategoryLabel =
    selectedCategories.length === 0
      ? 'همه دسته‌ها'
      : selectedCategories.length <= 2
        ? selectedCategories.join('، ')
        : `${selectedCategories.slice(0, 2).join('، ')} (+${formatPersianNumber(selectedCategories.length - 2)} مورد دیگر)`;

  return (
    <div
      className={
        isFocusMode
          ? 'w-full min-h-screen flex flex-col px-4 sm:px-6 lg:px-10 py-4 sm:py-5 gap-4'
          : 'app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6'
      }
    >
      {isFocusMode ? (
        <div className="flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onExitFocusMode}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="بازگشت به نمای کامل (کلید Esc)"
          >
            <Minimize2 className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>خروج از تمام‌صفحه</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'خاموش کردن صدای پاسخ' : 'روشن کردن صدای پاسخ'}
              className="inline-flex items-center justify-center p-2.5 text-sm text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              aria-label={soundEnabled ? 'خاموش کردن صدای پاسخ' : 'روشن کردن صدای پاسخ'}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={onNextQuestion}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[var(--accent-ink)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="رفتن به سوال تصادفی بعدی"
            >
              <Shuffle className="w-4 h-4" aria-hidden="true" />
              <span>سوال بعدی</span>
            </button>
          </div>
        </div>
      ) : (
        /* Quiet, Distraction-Free Top Utility Strip */
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span>
              امتیاز:{' '}
              <strong className="font-semibold text-[var(--accent-ink)]">
                {formatPersianNumber(meta.totalScore)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              هدف امروز:{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {formatPersianNumber(analytics.todayAnswered)} / {formatPersianNumber(analytics.dailyGoal)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setDraftCategories(selectedCategories);
                setDraftDifficulty(selectedDifficulty);
                setIsCategoryPickerOpen((prev) => !prev);
              }}
              className="text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              محدوده: {activeCategoryLabel}
              {selectedDifficulty !== 'ALL' ? ` (${selectedDifficulty})` : ''}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDraftCategories(selectedCategories);
                setDraftDifficulty(selectedDifficulty);
                setIsCategoryPickerOpen((prev) => !prev);
              }}
              aria-expanded={isCategoryPickerOpen}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isCategoryPickerOpen || selectedCategories.length > 0
                  ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                انتخاب دسته‌ها
                {selectedCategories.length > 0
                  ? ` (${formatPersianNumber(selectedCategories.length)})`
                  : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'خاموش کردن صدای پاسخ' : 'روشن کردن صدای پاسخ'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              )}
              <span>{soundEnabled ? 'صدا روشن' : 'صدا خاموش'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleFocusMode}
              title="حالت تمام‌صفحه برای تمرکز کامل روی سوال (کلید F)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--accent-ink)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              <span>تمام‌صفحه (تمرکز)</span>
            </button>

            <button
              type="button"
              onClick={() => openUtilityTab('settings')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تنظیمات</span>
            </button>

            <button
              type="button"
              onClick={onNextQuestion}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>سوال تصادفی دیگر</span>
            </button>
          </div>
        </div>
      )}

      {/* Multi-Category Quiz Launcher Panel */}
      {!isFocusMode && isCategoryPickerOpen && (
        <section
          aria-label="انتخاب یک یا چند دسته‌بندی برای شروع آزمون"
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--card-shadow)] space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
            <div>
              <h2 className="font-serif text-base font-bold text-[var(--text-primary)]">
                شروع سوالات از یک یا چند دسته‌بندی دلخواه
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                یک یا چند موضوع را انتخاب کنید تا سوالات و ترتیب گزینه‌ها به‌صورت کاملاً تصادفی نمایش داده شوند.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDraftCategories([])}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  draftCategories.length === 0
                    ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                همه {formatPersianNumber(allCategories.length)} دسته‌بندی
              </button>
              <button
                type="button"
                onClick={() => setIsCategoryPickerOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="بستن انتخابگر دسته‌بندی‌ها"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {allCategories.map((cat) => {
              const isChecked = draftCategories.includes(cat);
              const count = categoryCountMap.get(cat) ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  onClick={() => toggleDraftCategory(cat)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-right text-xs transition-colors cursor-pointer ${
                    isChecked
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--accent-ink)]/50 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        isChecked
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3" aria-hidden="true" />}
                    </span>
                    <span className="truncate">{cat}</span>
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                    {formatPersianNumber(count)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">سطح سختی:</span>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setDraftDifficulty('ALL')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    draftDifficulty === 'ALL'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  همه سطوح
                </button>
                {DIFFICULTY_LEVELS.map((lvl) => (
                  <button
                    key={lvl.value}
                    type="button"
                    data-difficulty-level={lvl.level}
                    onClick={() => setDraftDifficulty(lvl.value)}
                    title={`${lvl.shortLabel} (${lvl.tierTitle}) — ${formatPersianNumber(lvl.basePoints)} امتیاز`}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      draftDifficulty === lvl.value
                        ? 'diff-badge border shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="diff-dot h-2 w-2 rounded-full shrink-0" aria-hidden="true" />
                    <span>{formatPersianNumber(lvl.level)}</span>
                  </button>
                ))}
              </div>
              <span className="text-xs text-[var(--text-muted)] tabular-nums mr-1">
                ({formatPersianNumber(draftMatchingCount)} سوال آماده)
              </span>
            </div>

            <button
              type="button"
              disabled={draftMatchingCount === 0}
              onClick={() => {
                onApplySelection(draftCategories, draftDifficulty, true);
                setIsCategoryPickerOpen(false);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {draftCategories.length === 0
                  ? 'شروع تصادفی از همه دسته‌ها'
                  : `شروع تصادفی (${formatPersianNumber(draftCategories.length)} دسته)`}
              </span>
            </button>
          </div>
        </section>
      )}

      {!isFocusMode && fallbackNotice && (
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          {fallbackNotice}
        </div>
      )}

      {/* Primary Centerpiece: Focused Question & 4 Answer Options */}
      <section
        aria-label="سوال و گزینه‌های پاسخ"
        className={isFocusMode ? 'flex-1 flex flex-col' : undefined}
      >
        {!currentQuestion ? (
          <div
            className={`rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center shadow-[var(--card-shadow)] ${
              isFocusMode ? 'flex-1 flex flex-col items-center justify-center' : ''
            }`}
          >
            <h2
              className={`font-serif font-semibold text-[var(--text-primary)] ${
                isFocusMode ? 'text-2xl sm:text-3xl' : 'text-xl'
              }`}
            >
              با فیلترهای فعلی سوالی یافت نشد
            </h2>
            <p
              className={`mt-2 text-[var(--text-secondary)] ${
                isFocusMode ? 'text-base sm:text-lg' : 'text-sm'
              }`}
            >
              ترکیب دسته‌بندی یا سطح سختی را تغییر دهید یا از بخش ارتقای بانک، سوالات جدید اضافه کنید.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onApplySelection([], 'ALL', true)}
                className="px-4 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] rounded-lg hover:bg-[var(--bg-subtle-hover)] transition-colors cursor-pointer"
              >
                نمایش همه سوالات
              </button>
              <button
                type="button"
                onClick={onNavigateCurator}
                className="px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                افزودن یا گردآوری سوال
              </button>
            </div>
          </div>
        ) : (
          <motion.article
            key={presentationKey}
            data-difficulty-level={getDifficultyMeta(currentQuestion.difficulty).level}
            initial={{opacity: 0, y: 6}}
            animate={{opacity: 1, y: 0}}
            transition={{duration: 0.16}}
            className={`diff-card-accent rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--card-shadow)] ${
              isFocusMode
                ? 'flex-1 flex flex-col justify-between p-6 sm:p-10 lg:p-12 xl:p-14'
                : 'p-6 sm:p-8 md:p-10'
            }`}
          >
            <div className={isFocusMode ? 'flex-1 flex flex-col justify-center' : undefined}>
              {/* Unboxed 1-Line Metadata Header with Difficulty Color & Points */}
              <div
                className={`diff-header-wash rounded-t-xl flex flex-wrap items-center justify-between gap-3 text-[var(--text-secondary)] border-b border-[var(--border-hairline)] ${
                  isFocusMode
                    ? '-mx-6 -mt-6 sm:-mx-10 sm:-mt-10 lg:-mx-12 lg:-mt-12 xl:-mx-14 xl:-mt-14 px-6 sm:px-10 lg:px-12 xl:px-14 pt-5 pb-4 text-sm sm:text-base mb-auto'
                    : '-mx-6 -mt-6 sm:-mx-8 sm:-mt-8 md:-mx-10 md:-mt-10 px-6 sm:px-8 md:px-10 pt-4 pb-3.5 text-xs'
                }`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  {currentQuestion.code && (
                    <QuestionCodeBadge
                      code={currentQuestion.code}
                      compact={isFocusMode}
                      showCopyLink={!isFocusMode}
                    />
                  )}
                  <span className="font-semibold text-[var(--accent-ink)]">
                    {currentQuestion.category}
                  </span>
                  <DifficultyBadge
                    difficulty={currentQuestion.difficulty}
                    showPoints={true}
                    showMeter={true}
                  />
                  {!isFocusMode && (
                    <span className="tabular-nums text-[var(--text-muted)]">
                      نمایش {formatPersianNumber(currentQuestion.shownCount)} بار
                    </span>
                  )}
                </div>

                {!isFocusMode && (
                  <button
                    type="button"
                    onClick={() => setIsEditingQuestion(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer whitespace-nowrap"
                    title="تصحیح سوال، سطح سختی یا گزینه صحیح"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تصحیح</span>
                  </button>
                )}
              </div>

              <div className={isFocusMode ? 'my-auto py-6 sm:py-8' : undefined}>
                {/* Question Stem */}
                <h1
                  className={`font-serif font-semibold text-[var(--text-primary)] [text-wrap:balance] whitespace-pre-line ${
                    isFocusMode
                      ? 'text-2xl sm:text-3xl md:text-4xl xl:text-[2.75rem] leading-[1.7] tracking-normal'
                      : 'mt-6 text-xl sm:text-2xl leading-[1.9]'
                  }`}
                >
                  <MathRichText text={currentQuestion.questionText} />
                </h1>

                {/* Optional Figure, Formula, and Chart Display */}
                <QuestionVisuals media={currentQuestion.media} />

                {/* Focused 4-Option Group */}
                <div
                  className={`grid grid-cols-1 md:grid-cols-2 ${
                    isFocusMode ? 'mt-8 sm:mt-10 lg:mt-12 gap-5 lg:gap-6' : 'mt-7 gap-4'
                  }`}
                  role="radiogroup"
                  aria-label="گزینه‌های پاسخ"
                >
              {optionPermutation.map((originalIdx, displayIdx) => {
                const optText = currentQuestion.options[originalIdx];
                const isAnswered = selectedOriginalIndex !== null;
                const isPending = !isAnswered && originalIdx === pendingOriginalIndex;
                const isCorrectOption = originalIdx === currentQuestion.correctIndex;
                const isUserPick = originalIdx === selectedOriginalIndex;

                let containerClasses =
                  'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:border-[var(--accent-ink)] hover:bg-[var(--accent-soft)] text-[var(--text-primary)]';
                let badgeClasses =
                  'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]';

                if (isPending) {
                  containerClasses =
                    'border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/25 text-[var(--text-primary)]';
                  badgeClasses = 'bg-[var(--accent)] border-[var(--accent)] text-white';
                } else if (isAnswered) {
                  if (isCorrectOption) {
                    containerClasses =
                      'border-[var(--success)] bg-[var(--success-soft)] text-[var(--success-text)]';
                    badgeClasses =
                      'bg-[var(--success)] border-[var(--success)] text-white';
                  } else if (isUserPick) {
                    containerClasses =
                      'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger-text)]';
                    badgeClasses =
                      'bg-[var(--danger)] border-[var(--danger)] text-white';
                  } else {
                    containerClasses =
                      'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] opacity-70';
                  }
                }

                return (
                  <button
                    key={`${currentQuestion.id}_${originalIdx}`}
                    type="button"
                    role="radio"
                    aria-checked={isAnswered ? isUserPick : isPending}
                    disabled={isAnswered || isSubmitting}
                    onClick={() => handleOptionSelect(originalIdx)}
                    className={`w-full ${
                      isFocusMode
                        ? 'min-h-[104px] sm:min-h-[120px] xl:min-h-[136px] px-6 py-5 sm:px-8 sm:py-6 rounded-2xl'
                        : 'min-h-[76px] px-5 py-4 rounded-xl'
                    } flex items-center justify-between gap-4 border text-right transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-ink)] ${
                      isAnswered ? 'cursor-default' : 'cursor-pointer'
                    } ${containerClasses}`}
                  >
                    <div className={`flex items-center min-w-0 ${isFocusMode ? 'gap-4 sm:gap-5' : 'gap-3.5'}`}>
                      <span
                        className={`flex shrink-0 items-center justify-center rounded-lg border font-semibold tabular-nums transition-colors ${
                          isFocusMode
                            ? 'h-11 w-11 sm:h-12 sm:w-12 text-base sm:text-lg font-bold rounded-xl'
                            : 'h-8 w-8 text-xs'
                        } ${badgeClasses}`}
                      >
                        {OPTION_LABELS[displayIdx]}
                      </span>
                      <span
                        className={`font-medium leading-relaxed ${
                          isFocusMode
                            ? 'text-lg sm:text-xl lg:text-2xl'
                            : 'text-[15px] sm:text-base'
                        }`}
                      >
                        <MathRichText text={optText} />
                      </span>
                    </div>

                    {isPending && (
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold text-[var(--accent-ink)] shrink-0 whitespace-nowrap ${
                          isFocusMode ? 'text-sm sm:text-base' : 'text-xs'
                        }`}
                      >
                        <Check className={isFocusMode ? 'w-5 h-5' : 'w-4 h-4'} aria-hidden="true" />
                        <span>در انتظار تایید</span>
                      </span>
                    )}
                    {isAnswered && isCorrectOption && (
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold text-[var(--success-ink)] shrink-0 whitespace-nowrap ${
                          isFocusMode ? 'text-sm sm:text-base' : 'text-xs'
                        }`}
                      >
                        <CheckCircle2 className={isFocusMode ? 'w-5 h-5' : 'w-4 h-4'} aria-hidden="true" />
                        <span>پاسخ صحیح</span>
                      </span>
                    )}
                    {isAnswered && !isCorrectOption && isUserPick && (
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold text-[var(--danger-ink)] shrink-0 whitespace-nowrap ${
                          isFocusMode ? 'text-sm sm:text-base' : 'text-xs'
                        }`}
                      >
                        <XCircle className={isFocusMode ? 'w-5 h-5' : 'w-4 h-4'} aria-hidden="true" />
                        <span>انتخاب شما</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Answer Confirmation Bar (prevents accidental clicks before submitting) */}
            {selectedOriginalIndex === null && pendingOriginalIndex !== null && (
              <motion.div
                initial={{opacity: 0, y: 4}}
                animate={{opacity: 1, y: 0}}
                transition={{duration: 0.14}}
                role="region"
                aria-label="تایید پاسخ انتخاب‌شده"
                className={`rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] flex flex-wrap items-center justify-between gap-3 ${
                  isFocusMode ? 'mt-6 px-6 py-4 sm:py-5' : 'mt-5 px-4 py-3.5'
                }`}
              >
                <div className={isFocusMode ? 'text-sm sm:text-base lg:text-lg text-[var(--text-primary)]' : 'text-xs sm:text-sm text-[var(--text-primary)]'}>
                  <span>
                    گزینه{' '}
                    <strong className="font-bold text-[var(--accent-ink)]">
                      {OPTION_LABELS[Math.max(0, optionPermutation.indexOf(pendingOriginalIndex))]}
                    </strong>{' '}
                    انتخاب شده است؛ برای ثبت نهایی تایید کنید یا گزینه دیگری برگزینید.
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setPendingOriginalIndex(null)}
                    className={`font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer whitespace-nowrap ${
                      isFocusMode ? 'px-4 py-2.5 text-sm sm:text-base' : 'px-3 py-2 text-xs'
                    }`}
                  >
                    انصراف / تغییر
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleConfirmAnswer()}
                    className={`inline-flex items-center gap-1.5 font-semibold text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap ${
                      isFocusMode ? 'px-6 py-2.5 text-sm sm:text-base' : 'px-4 py-2 text-xs'
                    }`}
                  >
                    {isSubmitting ? (
                      <Loader2 className={isFocusMode ? 'w-4 h-4 animate-spin' : 'w-3.5 h-3.5 animate-spin'} aria-hidden="true" />
                    ) : (
                      <Check className={isFocusMode ? 'w-4 h-4' : 'w-3.5 h-3.5'} aria-hidden="true" />
                    )}
                    <span>تایید و ثبت پاسخ</span>
                  </button>
                </div>
              </motion.div>
            )}

            {/* Immediate Result & Encyclopedic Explanation (shown only after answering) */}
            {latestResult && (
              <motion.div
                initial={{opacity: 0, y: 4}}
                animate={{opacity: 1, y: 0}}
                transition={{duration: 0.14}}
                className={`pt-6 border-t border-[var(--border-hairline)] ${
                  isFocusMode ? 'mt-8 sm:mt-10' : 'mt-8'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {selectedOriginalIndex === currentQuestion.correctIndex ? (
                      <CheckCircle2
                        className={isFocusMode ? 'w-6 h-6 sm:w-7 sm:h-7 text-[var(--success-ink)]' : 'w-5 h-5 text-[var(--success-ink)]'}
                        aria-hidden="true"
                      />
                    ) : (
                      <XCircle
                        className={isFocusMode ? 'w-6 h-6 sm:w-7 sm:h-7 text-[var(--danger-ink)]' : 'w-5 h-5 text-[var(--danger-ink)]'}
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`font-bold ${
                        isFocusMode ? 'text-base sm:text-lg lg:text-xl' : 'text-sm'
                      } ${
                        selectedOriginalIndex === currentQuestion.correctIndex
                          ? 'text-[var(--success-ink)]'
                          : 'text-[var(--danger-ink)]'
                      }`}
                    >
                      {selectedOriginalIndex === currentQuestion.correctIndex
                        ? (() => {
                            const diffMeta = getDifficultyMeta(currentQuestion.difficulty);
                            const bonus = Math.max(
                              0,
                              latestResult.pointsEarned - diffMeta.basePoints
                            );
                            return bonus > 0
                              ? `آفرین! پاسخ درست بود (+${formatPersianNumber(latestResult.pointsEarned)} امتیاز: ${formatPersianNumber(diffMeta.basePoints)} پایه + ${formatPersianNumber(bonus)} پاداش زنجیره · ${diffMeta.shortLabel})`
                              : `آفرین! پاسخ درست بود (+${formatPersianNumber(latestResult.pointsEarned)} امتیاز · ${diffMeta.shortLabel})`;
                          })()
                        : 'پاسخ نادرست بود — گزینه صحیح مشخص شده است'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleRequestDeepDive()}
                      disabled={isLoadingDeepDive}
                      className={`inline-flex items-center gap-1.5 font-medium text-[var(--accent-ink)] bg-[var(--bg-input)] border border-[var(--border-hairline)] rounded-lg hover:bg-[var(--bg-subtle)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isFocusMode ? 'px-4 py-2.5 text-sm' : 'px-3 py-2 text-xs'
                      }`}
                    >
                      {isLoadingDeepDive ? (
                        <Loader2 className={isFocusMode ? 'w-4 h-4 animate-spin' : 'w-3.5 h-3.5 animate-spin'} aria-hidden="true" />
                      ) : (
                        <Sparkles className={isFocusMode ? 'w-4 h-4' : 'w-3.5 h-3.5'} aria-hidden="true" />
                      )}
                      <span>توضیح عمیق‌تر</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingQuestion(true)}
                      className={`inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] rounded-lg hover:bg-[var(--bg-subtle-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isFocusMode ? 'px-4 py-2.5 text-sm' : 'px-3 py-2 text-xs'
                      }`}
                    >
                      <Pencil className={isFocusMode ? 'w-4 h-4' : 'w-3.5 h-3.5'} aria-hidden="true" />
                      <span>تصحیح پاسخ</span>
                    </button>
                    <button
                      type="button"
                      onClick={onNextQuestion}
                      className={`inline-flex items-center gap-2 font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isFocusMode ? 'px-5 py-2.5 text-sm sm:text-base' : 'px-4 py-2 text-xs'
                      }`}
                    >
                      <span>سوال بعدی</span>
                      <ArrowLeft className={isFocusMode ? 'w-4 h-4' : 'w-3.5 h-3.5'} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <p
                  className={`mt-4 leading-[1.95] text-[var(--text-secondary)] ${
                    isFocusMode ? 'text-base sm:text-lg lg:text-xl' : 'text-sm'
                  }`}
                >
                  <MathRichText text={currentQuestion.explanation} />
                </p>

                {deepDiveError && (
                  <div className="mt-3 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger-text)]">
                    {deepDiveError}
                  </div>
                )}

                {deepDiveNote && (
                  <div
                    className={`mt-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-2 leading-[1.85] text-[var(--text-primary)] ${
                      isFocusMode ? 'text-sm sm:text-base' : 'text-xs'
                    }`}
                  >
                    <p className="font-semibold text-[var(--accent-ink)]">
                      یادداشت دانشنامه‌ای تکمیلی:
                    </p>
                    <p className="text-[var(--text-secondary)]">{deepDiveNote.deepNote}</p>
                    {deepDiveNote.memoryTip && (
                      <p className="pt-2 border-t border-[var(--border-hairline)] text-[var(--text-secondary)]">
                        <strong className="text-[var(--success-ink)]">نکته به خاطر سپردن:</strong>{' '}
                        {deepDiveNote.memoryTip}
                      </p>
                    )}
                  </div>
                )}

                <div
                  className={`mt-4 flex flex-wrap items-center gap-3 text-[var(--text-muted)] ${
                    isFocusMode ? 'text-xs sm:text-sm' : 'text-xs'
                  }`}
                >
                  <span>منبع: {currentQuestion.sourceName}</span>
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
                        className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                      >
                        <span>مشاهده پیوند منبع</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </>
                  )}
                </div>
              </motion.div>
            )}

            {!isFocusMode &&
              onToggleBookmark &&
              onSetBookmarkCollections &&
              onCreateCollection &&
              onSaveNote &&
              onSaveStudyGuide && (
                <div className="mt-6">
                  <QuestionStudyTools
                    question={currentQuestion}
                    bookmark={
                      bookmarks?.find(
                        (b) => b.questionId === currentQuestion.id && !b.deletedAt
                      ) ?? null
                    }
                    note={
                      questionNotes?.find(
                        (n) => n.questionId === currentQuestion.id && !n.deletedAt
                      ) ?? null
                    }
                    collections={(studyCollections ?? []).filter((c) => !c.deletedAt)}
                    isAnswered={selectedOriginalIndex !== null}
                    onToggleBookmark={onToggleBookmark}
                    onSetBookmarkCollections={onSetBookmarkCollections}
                    onCreateCollection={onCreateCollection}
                    onSaveNote={onSaveNote}
                    onSaveStudyGuide={onSaveStudyGuide}
                  />
                </div>
              )}
              </div>
            </div>
          </motion.article>
        )}
      </section>

      {/* Secondary & Auxiliary Panels Moved Below Into Clean Tabs (hidden in focus mode) */}
      {!isFocusMode && (
        <section
          ref={utilityDeckRef}
          aria-label="جزئیات تکمیلی، کارنامه و تنظیمات آزمون"
          className="pt-4 space-y-4"
        >
        <div
          className="flex items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)] w-full sm:w-fit overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="تب‌های اطلاعات جانبی آزمون"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeUtilityTab === 'stats'}
            onClick={() => setActiveUtilityTab('stats')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeUtilityTab === 'stats'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>کارنامه و هدف روزانه</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeUtilityTab === 'history'}
            onClick={() => setActiveUtilityTab('history')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeUtilityTab === 'history'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">
              سابقه این سوال ({formatPersianNumber(priorHistory.length)})
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeUtilityTab === 'settings'}
            onClick={() => setActiveUtilityTab('settings')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeUtilityTab === 'settings'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>فیلترها، حالت و ظاهر</span>
          </button>
        </div>

        {/* Tab 1: Scorecard, Daily Goal & Shortcuts */}
        {activeUtilityTab === 'stats' && (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)] space-y-6">
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <dt className="text-xs text-[var(--text-muted)]">امتیاز کل</dt>
                <dd className="mt-1 text-xl font-bold text-[var(--accent-ink)] tabular-nums">
                  {formatPersianNumber(meta.totalScore)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">دقت پاسخ‌گویی</dt>
                <dd className="mt-1 text-xl font-bold text-[var(--text-primary)] tabular-nums">
                  {formatPersianNumber(accuracy)}٪
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">زنجیره صحیح</dt>
                <dd className="mt-1 text-xl font-bold text-[var(--success-ink)] tabular-nums">
                  {formatPersianNumber(meta.currentStreak)}
                  <span className="text-xs font-normal text-[var(--text-muted)] mr-1.5">
                    (رکورد: {formatPersianNumber(meta.bestStreak)})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">مجموع پاسخ‌ها / کل بانک</dt>
                <dd className="mt-1 text-xl font-bold text-[var(--text-primary)] tabular-nums">
                  {formatPersianNumber(meta.totalAnswered)}
                  <span className="text-xs font-normal text-[var(--text-muted)] mr-1.5">
                    / {formatPersianNumber(questions.length)} ({formatPersianNumber(unseenCount)} جدید)
                  </span>
                </dd>
              </div>
            </dl>

            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Target className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                  <span>پیشرفت هدف روزانه</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums font-semibold text-[var(--text-primary)]">
                    {formatPersianNumber(analytics.todayAnswered)} /{' '}
                    {formatPersianNumber(analytics.dailyGoal)}
                  </span>
                  <select
                    aria-label="تنظیم هدف روزانه"
                    value={analytics.dailyGoal}
                    onChange={(e) => void onUpdateDailyGoal(Number(e.target.value))}
                    className="h-7 rounded border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-secondary)] cursor-pointer"
                  >
                    <option value={5}>۵</option>
                    <option value={10}>۱۰</option>
                    <option value={15}>۱۵</option>
                    <option value={25}>۲۵</option>
                    <option value={40}>۴۰</option>
                  </select>
                </div>
              </div>
              <div className="h-2 w-full rounded-md bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className={`h-full rounded-md transition-all duration-200 ${
                    analytics.dailyGoalPercent >= 100
                      ? 'bg-[var(--success)]'
                      : 'bg-[var(--accent)]'
                  }`}
                  style={{width: `${analytics.dailyGoalPercent}%`}}
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
              <p>
                میانبرها: کلیدهای{' '}
                <span className="font-mono bg-[var(--bg-input)] text-[var(--text-primary)] px-1.5 py-0.5 rounded border border-[var(--border-hairline)]">
                  1
                </span>{' '}
                تا{' '}
                <span className="font-mono bg-[var(--bg-input)] text-[var(--text-primary)] px-1.5 py-0.5 rounded border border-[var(--border-hairline)]">
                  4
                </span>{' '}
                برای انتخاب گزینه،{' '}
                <span className="font-mono bg-[var(--bg-input)] text-[var(--text-primary)] px-1.5 py-0.5 rounded border border-[var(--border-hairline)]">
                  Enter
                </span>{' '}
                برای تایید پاسخ و سپس سوال بعدی، و{' '}
                <span className="font-mono bg-[var(--bg-input)] text-[var(--text-primary)] px-1.5 py-0.5 rounded border border-[var(--border-hairline)]">
                  F
                </span>{' '}
                برای تمام‌صفحه.
              </p>
              <button
                type="button"
                onClick={onOpenCommandPalette}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>جستجوی سریع</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]" dir="ltr">
                  Ctrl+K
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Tab 2: Exposure & Answer History of Current Question */}
        {activeUtilityTab === 'history' && (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)] space-y-4">
            {!currentQuestion ? (
              <p className="text-xs text-[var(--text-muted)]">
                سوالی در حال نمایش نیست.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)] pb-3 border-b border-[var(--border-hairline)]">
                  <span>
                    تعداد کل نمایش این سوال تاکنون:{' '}
                    <strong className="text-[var(--text-primary)] tabular-nums">
                      {formatPersianNumber(currentQuestion.shownCount)} بار
                    </strong>
                  </span>
                  <span>منبع: {currentQuestion.sourceName}</span>
                </div>

                {priorHistory.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    تا پیش از این نوبت، پاسخی برای این سوال در دیتابیس ثبت نشده بود.
                  </p>
                ) : (
                  <>
                    {/* Mobile stacked cards */}
                    <div className="md:hidden divide-y divide-[var(--border-hairline)]">
                      {priorHistory.map((item, idx) => (
                        <div key={item.id} className="py-3 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[var(--text-muted)] tabular-nums">
                              نوبت {formatPersianNumber(priorHistory.length - idx)} · {formatPersianDate(item.answeredAt)}
                            </span>
                            {item.isCorrect ? (
                              <span className="inline-flex items-center gap-1 font-medium text-[var(--success-ink)] shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>درست</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-[var(--danger-ink)] shrink-0">
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>نادرست</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[var(--text-primary)] leading-relaxed">
                            {currentQuestion.options[item.selectedIndex] ?? '—'}
                          </p>
                        </div>
                      ))}
                    </div>
                    {/* Desktop table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-right text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                            <th className="py-2 font-medium">نوبت</th>
                            <th className="py-2 font-medium">تاریخ و زمان</th>
                            <th className="py-2 font-medium">پاسخ شما در آن نوبت</th>
                            <th className="py-2 font-medium">نتیجه</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {priorHistory.map((item, idx) => (
                            <tr key={item.id} className="text-[var(--text-secondary)]">
                              <td className="py-2 tabular-nums text-[var(--text-muted)]">
                                {formatPersianNumber(priorHistory.length - idx)}
                              </td>
                              <td className="py-2 tabular-nums whitespace-nowrap">
                                {formatPersianDate(item.answeredAt)}
                              </td>
                              <td className="py-2 text-[var(--text-primary)]">
                                {currentQuestion.options[item.selectedIndex] ?? '—'}
                              </td>
                              <td className="py-2 whitespace-nowrap">
                                {item.isCorrect ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-[var(--success-ink)]">
                                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>درست</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 font-medium text-[var(--danger-ink)]">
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
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* Tab 3: Filters, Selection Mode, Sound & Theme */}
        {activeUtilityTab === 'settings' && (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)] space-y-5">
            <div>
              <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                حالت انتخاب سوال
              </p>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)] w-fit">
                <button
                  type="button"
                  onClick={() => onChangeMode(QuizSelectionMode.Random)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectionMode === QuizSelectionMode.Random
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>مرور اشتباهات</span>
                </button>
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  فیلتر دسته‌بندی‌ها (انتخاب یک یا چند دسته‌بندی)
                </p>
                <button
                  type="button"
                  onClick={() => onChangeCategories([])}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    selectedCategories.length === 0
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  همه دسته‌بندی‌ها ({formatPersianNumber(questions.length)})
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {allCategories.map((cat) => {
                  const isSelected = selectedCategories.includes(cat);
                  const count = categoryCountMap.get(cat) ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      onClick={() => toggleActiveCategoryImmediate(cat)}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-right text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--accent-ink)]/50 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                              : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" aria-hidden="true" />}
                        </span>
                        <span className="truncate">{cat}</span>
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatPersianNumber(count)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="max-w-sm">
                <label
                  htmlFor="quiz-diff-filter"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  فیلتر سطح سختی
                </label>
                <select
                  id="quiz-diff-filter"
                  value={selectedDifficulty}
                  onChange={(e) => onChangeDifficulty(e.target.value as DifficultyLevel | 'ALL')}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  <option value="ALL">همه سطوح سختی (۱ تا ۱۰)</option>
                  {DIFFICULTY_LEVELS.map((diff) => {
                    const count = questions.filter(
                      (q) => normalizeDifficultyLevel(q.difficulty) === diff.value
                    ).length;
                    return (
                      <option key={diff.value} value={diff.value}>
                        {diff.shortLabel} · {diff.tierTitle} ({formatPersianNumber(diff.basePoints)} امتیاز) — {formatPersianNumber(count)} سوال
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div className="pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                  تم ظاهری صفحه
                </p>
                <div
                  className="flex items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)] w-fit"
                  role="group"
                  aria-label="انتخاب تم ظاهری"
                >
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTheme(opt.id)}
                      aria-pressed={theme === opt.id}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        theme === opt.id
                          ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {renderThemeIcon(opt.id)}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                  بازخورد صوتی پاسخ‌ها
                </p>
                <button
                  type="button"
                  onClick={handleToggleSound}
                  aria-pressed={soundEnabled}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                >
                  {soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-[var(--success-ink)]" aria-hidden="true" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
                  )}
                  <span>
                    {soundEnabled
                      ? 'پخش صدای پاسخ صحیح و غلط فعال است'
                      : 'پخش صدای پاسخ‌ها غیرفعال است'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
        </section>
      )}

      {isEditingQuestion && currentQuestion && (
        <QuestionEditorModal
          question={currentQuestion}
          existingQuestions={questions}
          onClose={() => setIsEditingQuestion(false)}
          onSave={onCorrectQuestion}
        />
      )}
    </div>
  );
};
