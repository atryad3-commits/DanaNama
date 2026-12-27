import React, {useDeferredValue, useMemo, useState} from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  CopyCheck,
  ExternalLink,
  Eye,
  GitMerge,
  Loader2,
  Pencil,
  Play,
  ScanSearch,
  Search,
  Shuffle,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DifficultyLevel,
  KnowledgeQuestion,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  QuestionOrigin,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {buildProfileQuestionStatsMap, computeKnowledgeAnalytics} from '../utils/analytics';
import {DuplicateGroup, scanDuplicateGroups} from '../utils/deduplication';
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
import {findQuestionByCode, matchesQuestionCode} from '../utils/questionCode';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {QuestionEditorModal} from './QuestionEditorModal';
import {MathRichText, QuestionVisuals} from './QuestionVisuals';

interface CatalogViewProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  profileHistory?: ProfileAnswerHistoryEntry[];
  onStartFilteredQuiz: (categories: QuestionCategory[], difficulty: DifficultyLevel | 'ALL') => void;
  onPracticeSingleQuestion: (question: KnowledgeQuestion) => void;
  onCorrectQuestion: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
  onDeleteQuestion: (questionId: string) => Promise<void>;
  onMergeDuplicates: (
    keepId: string,
    duplicateIds: string[]
  ) => Promise<{kept: KnowledgeQuestion; removedCount: number}>;
}

const ORIGIN_LABEL: Record<QuestionOrigin, string> = {
  [QuestionOrigin.Seed]: 'بانک پایه',
  [QuestionOrigin.AutoWeb]: 'گردآوری وب',
  [QuestionOrigin.Manual]: 'افزوده‌شده دستی',
  [QuestionOrigin.Import]: 'ورودی فایل',
};

export const CatalogView: React.FC<CatalogViewProps> = ({
  questions,
  meta,
  profileHistory,
  onStartFilteredQuiz,
  onPracticeSingleQuestion,
  onCorrectQuestion,
  onDeleteQuestion,
  onMergeDuplicates,
}) => {
  const [groupMode, setGroupMode] = useState<'category' | 'difficulty'>('category');
  const [selectedQuizCategories, setSelectedQuizCategories] = useState<QuestionCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [originFilter, setOriginFilter] = useState<QuestionOrigin | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [codeJumpInput, setCodeJumpInput] = useState('');
  const [codeJumpError, setCodeJumpError] = useState<string | null>(null);
  const [inspectingQuestion, setInspectingQuestion] = useState<KnowledgeQuestion | null>(null);
  const [editingQuestion, setEditingQuestion] = useState<KnowledgeQuestion | null>(null);

  // Duplicate scanner & cleanup state
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanGroups, setScanGroups] = useState<DuplicateGroup<KnowledgeQuestion>[] | null>(null);
  const [keepChoices, setKeepChoices] = useState<Record<string, string>>({});
  const [isMerging, setIsMerging] = useState(false);
  const [scanNotice, setScanNotice] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const handleJumpByCode = (e: React.FormEvent, mode: 'inspect' | 'quiz' = 'inspect') => {
    e.preventDefault();
    setCodeJumpError(null);
    const trimmed = codeJumpInput.trim();
    if (!trimmed) return;
    const found = findQuestionByCode(questions, trimmed);
    if (!found) {
      setCodeJumpError(`سوالی با کد «${trimmed}» در بانک یافت نشد.`);
      return;
    }
    if (mode === 'quiz') {
      onPracticeSingleQuestion(found);
    } else {
      setInspectingQuestion(found);
    }
  };

  const runDuplicateScan = (sourceQuestions: KnowledgeQuestion[] = questions) => {
    setIsScanning(true);
    setIsScannerOpen(true);
    window.setTimeout(() => {
      try {
        const groups = scanDuplicateGroups(sourceQuestions);
        const nextKeep: Record<string, string> = {};
        for (const g of groups) {
          nextKeep[g.id] = g.recommendedKeepId;
        }
        setScanGroups(groups);
        setKeepChoices(nextKeep);
      } finally {
        setIsScanning(false);
      }
    }, 16);
  };

  const handleMergeGroup = async (group: DuplicateGroup<KnowledgeQuestion>) => {
    const keepId = keepChoices[group.id] || group.recommendedKeepId;
    const duplicateIds = group.items.map((item) => item.id).filter((id) => id !== keepId);
    if (duplicateIds.length === 0) return;

    setIsMerging(true);
    setScanNotice(null);
    try {
      const res = await onMergeDuplicates(keepId, duplicateIds);
      setScanGroups((prev) => (prev ? prev.filter((g) => g.id !== group.id) : null));
      setScanNotice({
        type: 'ok',
        text: `ادغام انجام شد؛ ${formatPersianNumber(res.removedCount)} نسخه اضافی حذف و تمام سوابق پاسخ و نمایش در سوال منتخب حفظ شد.`,
      });
    } catch (err) {
      setScanNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ادغام سوالات تکراری.',
      });
    } finally {
      setIsMerging(false);
    }
  };

  const handleDeleteGroupExtras = async (group: DuplicateGroup<KnowledgeQuestion>) => {
    const keepId = keepChoices[group.id] || group.recommendedKeepId;
    const duplicateIds = group.items.map((item) => item.id).filter((id) => id !== keepId);
    if (duplicateIds.length === 0) return;

    setIsMerging(true);
    setScanNotice(null);
    try {
      for (const dupId of duplicateIds) {
        await onDeleteQuestion(dupId);
      }
      setScanGroups((prev) => (prev ? prev.filter((g) => g.id !== group.id) : null));
      setScanNotice({
        type: 'ok',
        text: `${formatPersianNumber(duplicateIds.length)} نسخه اضافی بدون ادغام سوابق حذف شد.`,
      });
    } catch (err) {
      setScanNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در حذف نسخه‌های اضافی.',
      });
    } finally {
      setIsMerging(false);
    }
  };

  const handleMergeAllExact = async () => {
    if (!scanGroups) return;
    const exactGroups = scanGroups.filter((g) => g.kind === 'exact');
    if (exactGroups.length === 0) return;

    setIsMerging(true);
    setScanNotice(null);
    let totalRemoved = 0;
    const doneIds = new Set<string>();
    try {
      for (const group of exactGroups) {
        const keepId = keepChoices[group.id] || group.recommendedKeepId;
        const duplicateIds = group.items.map((item) => item.id).filter((id) => id !== keepId);
        if (duplicateIds.length === 0) continue;
        const res = await onMergeDuplicates(keepId, duplicateIds);
        totalRemoved += res.removedCount;
        doneIds.add(group.id);
      }
      setScanGroups((prev) => (prev ? prev.filter((g) => !doneIds.has(g.id)) : null));
      setScanNotice({
        type: 'ok',
        text: `همه تکراری‌های دقیق ادغام شدند؛ مجموعاً ${formatPersianNumber(totalRemoved)} نسخه تکراری پاک‌سازی و سوابق آن‌ها ادغام شد.`,
      });
    } catch (err) {
      setScanNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ادغام خودکار تکراری‌های دقیق.',
      });
    } finally {
      setIsMerging(false);
    }
  };

  const exactGroupCount = useMemo(
    () => (scanGroups ? scanGroups.filter((g) => g.kind === 'exact').length : 0),
    [scanGroups]
  );

  const toggleQuizCategory = (cat: QuestionCategory) => {
    setSelectedQuizCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const analytics = useMemo(
    () => computeKnowledgeAnalytics(questions, meta, profileHistory),
    [questions, meta, profileHistory]
  );
  const maxDayTotal = Math.max(1, ...analytics.last7Days.map((d) => d.total));

  const profileStatsMap = useMemo(
    () => (profileHistory ? buildProfileQuestionStatsMap(profileHistory) : null),
    [profileHistory]
  );

  // Single O(N) pass for all 16 categories and 10 difficulty tiers (prevents 26 full scans on 11k+ banks)
  const {categorySummaries, difficultySummaries} = useMemo(() => {
    const catAcc = new Map<
      QuestionCategory,
      {total: number; unseen: number; answers: number; correct: number}
    >();
    for (const cat of Object.values(QuestionCategory)) {
      catAcc.set(cat, {total: 0, unseen: 0, answers: 0, correct: 0});
    }

    const diffAcc = new Map<
      DifficultyLevel,
      {total: number; unseen: number; answers: number; correct: number}
    >();
    for (const d of DIFFICULTY_LEVELS) {
      diffAcc.set(d.value, {total: 0, unseen: 0, answers: 0, correct: 0});
    }

    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      let historyLen = 0;
      let correctCount = 0;
      let isUnseen = 0;

      if (profileStatsMap) {
        const ps = profileStatsMap.get(q.id);
        historyLen = ps?.totalAns ?? 0;
        correctCount = ps?.correctAns ?? 0;
        isUnseen = historyLen === 0 ? 1 : 0;
      } else {
        historyLen = q.answerHistory.length;
        for (let j = 0; j < historyLen; j += 1) {
          if (q.answerHistory[j].isCorrect) correctCount += 1;
        }
        isUnseen = q.shownCount === 0 ? 1 : 0;
      }

      const cBucket = catAcc.get(q.category);
      if (cBucket) {
        cBucket.total += 1;
        cBucket.unseen += isUnseen;
        cBucket.answers += historyLen;
        cBucket.correct += correctCount;
      }

      const normDiff = normalizeDifficultyLevel(q.difficulty);
      const dBucket = diffAcc.get(normDiff);
      if (dBucket) {
        dBucket.total += 1;
        dBucket.unseen += isUnseen;
        dBucket.answers += historyLen;
        dBucket.correct += correctCount;
      }
    }

    const categories = Object.values(QuestionCategory).map((cat) => {
      const b = catAcc.get(cat)!;
      return {
        category: cat,
        total: b.total,
        unseen: b.unseen,
        accuracy: b.answers > 0 ? Math.round((b.correct / b.answers) * 100) : null,
      };
    });

    const difficulties = DIFFICULTY_LEVELS.map((diffMeta) => {
      const b = diffAcc.get(diffMeta.value)!;
      return {
        meta: diffMeta,
        difficulty: diffMeta.value,
        total: b.total,
        unseen: b.unseen,
        accuracy: b.answers > 0 ? Math.round((b.correct / b.answers) * 100) : null,
      };
    });

    return {categorySummaries: categories, difficultySummaries: difficulties};
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    const qRaw = deferredSearchQuery.trim();
    const qLower = qRaw.toLowerCase();
    const out: KnowledgeQuestion[] = [];
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      if (categoryFilter !== 'ALL' && q.category !== categoryFilter) continue;
      if (
        difficultyFilter !== 'ALL' &&
        normalizeDifficultyLevel(q.difficulty) !== difficultyFilter
      ) {
        continue;
      }
      if (originFilter !== 'ALL' && q.origin !== originFilter) continue;
      if (qLower) {
        const matchedCode = matchesQuestionCode(q, qRaw);
        if (
          !matchedCode &&
          !q.questionText.toLowerCase().includes(qLower) &&
          !q.sourceName.toLowerCase().includes(qLower) &&
          !q.explanation.toLowerCase().includes(qLower) &&
          !q.options[0].toLowerCase().includes(qLower) &&
          !q.options[1].toLowerCase().includes(qLower) &&
          !q.options[2].toLowerCase().includes(qLower) &&
          !q.options[3].toLowerCase().includes(qLower)
        ) {
          continue;
        }
      }
      out.push(q);
    }
    return out;
  }, [questions, categoryFilter, difficultyFilter, originFilter, deferredSearchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pagedQuestions = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredQuestions.slice(start, start + pageSize);
  }, [filteredQuestions, safePage, pageSize]);

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-9">
      {/* Categorized Overview (Topic OR Difficulty) */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
          <div className="space-y-1.5">
            <h1 className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text-primary)]">
              دسته‌بندی سوالات بر اساس موضوع و سطح سختی
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              مرور بانک دانستنی‌ها بر پایه حوزه دانشی یا درجه دشواری و شروع آزمون هدفمند
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => setGroupMode('category')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'category'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                بر اساس موضوع ({formatPersianNumber(categorySummaries.length)})
              </button>
              <button
                type="button"
                onClick={() => setGroupMode('difficulty')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'difficulty'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                بر اساس سختی ({formatPersianNumber(10)} سطح)
              </button>
            </div>

            {selectedQuizCategories.length > 0 && (
              <button
                type="button"
                onClick={() => onStartFilteredQuiz(selectedQuizCategories, 'ALL')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  شروع آزمون از {formatPersianNumber(selectedQuizCategories.length)} دسته انتخابی
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isScanning}
              onClick={() => {
                setScanNotice(null);
                runDuplicateScan();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              )}
              <span>{isScanning ? 'در حال اسکن...' : 'بررسی و پاک‌سازی تکراری‌ها'}</span>
            </button>

            <button
              type="button"
              onClick={() => onStartFilteredQuiz([], 'ALL')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedQuizCategories.length > 0
                  ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                  : 'text-white bg-[var(--accent)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>آزمون از همه</span>
            </button>
          </div>
        </div>

        {groupMode === 'category' ? (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {categorySummaries.map((item) => {
              const isTableFiltered = categoryFilter === item.category;
              const isPickedForQuiz = selectedQuizCategories.includes(item.category);
              return (
                <div
                  key={item.category}
                  className={`rounded-xl border p-5 transition-colors flex flex-col justify-between bg-[var(--bg-surface)] shadow-[var(--card-shadow)] ${
                    isPickedForQuiz || isTableFiltered
                      ? 'border-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--accent-ink)]/50'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isPickedForQuiz}
                        onClick={() => toggleQuizCategory(item.category)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent-ink)] cursor-pointer"
                      >
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                            isPickedForQuiz
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                              : 'border-[var(--border-strong)] bg-[var(--bg-input)]'
                          }`}
                        >
                          {isPickedForQuiz && <Check className="w-3 h-3" aria-hidden="true" />}
                        </span>
                        <span>{isPickedForQuiz ? 'انتخاب شده' : 'انتخاب ترکیبی'}</span>
                      </button>
                      <span>
                        {item.accuracy !== null
                          ? `دقت ${formatPersianNumber(item.accuracy)}٪`
                          : 'بدون پاسخ'}
                      </span>
                    </div>
                    <h2 className="mt-2.5 font-serif text-base font-bold text-[var(--text-primary)]">
                      {item.category}
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                      {formatPersianNumber(item.total)} سوال · {formatPersianNumber(item.unseen)} دیده‌نشده
                    </p>
                  </div>

                  <div className="mt-5 pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setCategoryFilter(isTableFiltered ? 'ALL' : item.category)}
                      className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                    >
                      {isTableFiltered ? 'نمایش همه در جدول' : 'فهرست سوالات'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFilteredQuiz([item.category], 'ALL')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-ink)] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>آزمون تکی</span>
                      <Play className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {difficultySummaries.map((item) => {
              const isSelected = difficultyFilter === item.difficulty;
              return (
                <div
                  key={item.difficulty}
                  data-difficulty-level={item.meta.level}
                  className={`diff-card-accent rounded-xl border p-5 transition-colors flex flex-col justify-between bg-[var(--bg-surface)] shadow-[var(--card-shadow)] ${
                    isSelected
                      ? 'border-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--accent-ink)]/50'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                      <DifficultyBadge
                        difficulty={item.difficulty}
                        showTierTitle={false}
                        compact={true}
                      />
                      <span className="font-semibold text-[var(--text-primary)]">
                        +{formatPersianNumber(item.meta.basePoints)} امتیاز
                      </span>
                    </div>
                    <h2 className="mt-2.5 font-serif text-base font-bold text-[var(--text-primary)]">
                      {item.meta.tierTitle}
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {item.meta.description}
                    </p>
                    <p className="mt-2.5 text-xs text-[var(--text-muted)] tabular-nums">
                      {formatPersianNumber(item.total)} سوال · {formatPersianNumber(item.unseen)} جدید
                      {item.accuracy !== null ? ` · دقت ${formatPersianNumber(item.accuracy)}٪` : ''}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setDifficultyFilter(isSelected ? 'ALL' : item.difficulty)}
                      className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                    >
                      {isSelected ? 'نمایش همه' : 'فهرست'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFilteredQuiz([], item.difficulty)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-ink)] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>شروع آزمون</span>
                      <Play className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Duplicate Scanner & Merge Panel */}
      {isScannerOpen && (isScanning || scanGroups !== null) && (
        <section
          aria-label="بررسی و پاک‌سازی سوالات تکراری"
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)] space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
            <div>
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <ScanSearch className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>بررسی و پاک‌سازی سوالات تکراری بانک</span>
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                شناسایی هوشمند موارد تکراری دقیق و بازنویسی‌های بسیار مشابه؛ در حالت ادغام، مجموع نمایش‌ها و تمامی سوابق پاسخ حفظ می‌شوند.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {exactGroupCount > 0 && (
                <button
                  type="button"
                  disabled={isMerging}
                  onClick={() => void handleMergeAllExact()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {isMerging ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    ادغام خودکار همه تکراری‌های دقیق ({formatPersianNumber(exactGroupCount)})
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={isMerging}
                onClick={() => runDuplicateScan()}
                className="px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                اسکن مجدد
              </button>
              <button
                type="button"
                onClick={() => setIsScannerOpen(false)}
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                aria-label="بستن پنل بررسی تکراری‌ها"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {scanNotice && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs ${
                scanNotice.type === 'ok'
                  ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                  : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
              }`}
            >
              {scanNotice.text}
            </div>
          )}

          {isScanning ? (
            <div className="flex items-center justify-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-8 text-sm text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
              <span>در حال بررسی سریع {formatPersianNumber(questions.length)} سوال برای کشف موارد تکراری...</span>
            </div>
          ) : !scanGroups || scanGroups.length === 0 ? (
            <div className="flex items-center gap-2.5 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-4 py-5 text-sm font-medium text-[var(--success-text)]">
              <CopyCheck className="w-5 h-5 text-[var(--success-ink)] shrink-0" aria-hidden="true" />
              <span>هیچ سوال تکراری یا بسیار مشابهی در بانک یافت نشد.</span>
            </div>
          ) : (
            <div className="space-y-4">
              {scanGroups.map((group) => {
                const selectedKeepId = keepChoices[group.id] || group.recommendedKeepId;
                return (
                  <div
                    key={group.id}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-semibold ${
                            group.kind === 'exact'
                              ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                              : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {group.kind === 'exact' ? 'تکراری دقیق' : 'شباهت بالا'} (
                            {formatPersianNumber(Math.round(group.maxScore * 100))}٪)
                          </span>
                        </span>
                        <span className="text-[var(--text-secondary)]">{group.reason}</span>
                      </div>

                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatPersianNumber(group.items.length)} نسخه مرتبط
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {group.items.map((item) => {
                        const isKept = selectedKeepId === item.id;
                        const mediaTags = [
                          item.media?.formulaLatex ? 'فرمول' : '',
                          item.media?.imageUrl ? 'شکل' : '',
                          item.media?.chart ? 'نمودار' : '',
                        ].filter(Boolean);

                        return (
                          <label
                            key={item.id}
                            data-difficulty-level={getDifficultyMeta(item.difficulty).level}
                            className={`diff-card-accent flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                              isKept
                                ? 'border-[var(--accent)] bg-[var(--bg-surface)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-surface)]'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`dup-keep-${group.id}`}
                              checked={isKept}
                              onChange={() =>
                                setKeepChoices((prev) => ({...prev, [group.id]: item.id}))
                              }
                              className="mt-1 h-4 w-4 accent-[var(--accent)] cursor-pointer shrink-0"
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                                {item.code && (
                                  <QuestionCodeBadge code={item.code} compact={true} />
                                )}
                                <span className="font-semibold text-[var(--accent-ink)]">
                                  {item.category}
                                </span>
                                <DifficultyBadge
                                  difficulty={item.difficulty}
                                  showPoints={false}
                                  showTierTitle={false}
                                  compact={true}
                                />
                                {item.id === group.recommendedKeepId && (
                                  <span className="font-semibold text-[var(--success-ink)]">
                                    پیشنهادی برای حفظ
                                  </span>
                                )}
                                <span className="tabular-nums text-[var(--text-muted)]">
                                  نمایش: {formatPersianNumber(item.shownCount)} · پاسخ:{' '}
                                  {formatPersianNumber(item.answerHistory.length)}
                                </span>
                                {mediaTags.length > 0 && (
                                  <span className="text-[var(--accent-ink)] font-medium">
                                    {mediaTags.join(' / ')}
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-medium text-[var(--text-primary)] leading-relaxed">
                                {item.questionText}
                              </p>
                              <p className="text-xs text-[var(--success-ink)]">
                                پاسخ صحیح: {item.options[item.correctIndex] ?? '—'}
                              </p>
                              {item.explanation && (
                                <p className="text-[11px] text-[var(--text-muted)] line-clamp-1">
                                  توضیح: {item.explanation} · منبع: {item.sourceName}
                                </p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[var(--border-hairline)]">
                      <button
                        type="button"
                        disabled={isMerging}
                        onClick={() => void handleDeleteGroupExtras(group)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--danger-border)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--danger-soft)] disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>حذف اضافی‌ها بدون ادغام</span>
                      </button>
                      <button
                        type="button"
                        disabled={isMerging}
                        onClick={() => void handleMergeGroup(group)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                      >
                        <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>ادغام در سوال انتخابی (حفظ سوابق)</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Real Learning Activity & Difficulty Distribution Analytics */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
              <h2 className="font-serif text-base font-bold text-[var(--text-primary)]">
                روند پاسخ‌گویی ۷ روز گذشته
              </h2>
            </div>
            <span className="text-xs text-[var(--text-secondary)] tabular-nums">
              امروز: {formatPersianNumber(analytics.todayAnswered)} از هدف{' '}
              {formatPersianNumber(analytics.dailyGoal)} سوال
            </span>
          </div>

          <div className="mt-5 grid grid-cols-7 gap-3 items-end h-32">
            {analytics.last7Days.map((day) => {
              const totalPct = Math.round((day.total / maxDayTotal) * 100);
              const correctPct =
                day.total > 0 ? Math.round((day.correct / maxDayTotal) * 100) : 0;
              return (
                <div
                  key={day.dateKey}
                  className="flex flex-col items-center gap-1.5 h-full justify-end"
                  title={`${day.label}: ${formatPersianNumber(day.total)} پاسخ (${formatPersianNumber(day.correct)} صحیح)`}
                >
                  <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                    {formatPersianNumber(day.total)}
                  </span>
                  <div className="w-full max-w-[30px] flex-1 flex items-end bg-[var(--bg-subtle)] rounded-md overflow-hidden">
                    <div
                      className="w-full bg-[var(--accent-soft)] relative transition-all duration-200 rounded-t-md"
                      style={{height: `${day.total > 0 ? Math.max(8, totalPct) : 0}%`}}
                    >
                      <div
                        className="absolute bottom-0 inset-x-0 bg-[var(--success)] rounded-t-md"
                        style={{
                          height:
                            totalPct > 0 ? `${Math.round((correctPct / totalPct) * 100)}%` : '0%',
                        }}
                      />
                    </div>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)] truncate max-w-full">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-5 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[var(--success)]" aria-hidden="true" />
              <span>پاسخ صحیح</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm bg-[var(--accent-soft)] border border-[var(--accent-ink)]/40"
                aria-hidden="true"
              />
              <span>سایر پاسخ‌ها</span>
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--card-shadow)] flex flex-col justify-between">
          <div>
            <h2 className="font-serif text-base font-bold text-[var(--text-primary)] pb-3 border-b border-[var(--border-hairline)]">
              توازن ۱۰ سطح دشواری بانک سوالات
            </h2>
            <div className="mt-4 space-y-2.5">
              {analytics.difficultyDistribution.map((item) => {
                const diffMeta = getDifficultyMeta(item.difficulty);
                return (
                  <div
                    key={item.difficulty}
                    data-difficulty-level={diffMeta.level}
                    className="space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                        <span className="diff-dot h-2 w-2 rounded-full shrink-0" aria-hidden="true" />
                        <span>
                          {diffMeta.shortLabel} ({diffMeta.tierTitle})
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          · {formatPersianNumber(diffMeta.basePoints)} امتیاز
                        </span>
                      </span>
                      <span className="text-[var(--text-secondary)] tabular-nums">
                        {formatPersianNumber(item.count)} سوال ({formatPersianNumber(item.percent)}٪)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-md bg-[var(--bg-subtle)] overflow-hidden">
                      <div
                        className="diff-bar h-full rounded-md transition-all duration-200"
                        style={{width: `${item.percent}%`}}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mt-4 pt-3 border-t border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] tabular-nums">
            سوالات نیازمند مرور هوشمند یا دیده‌نشده:{' '}
            <strong className="text-[var(--text-primary)]">
              {formatPersianNumber(analytics.dueForSmartReviewCount)}
            </strong>{' '}
            مورد
          </p>
        </div>
      </section>

      {/* Searchable Archive Table with Code Jump, Pagination, Difficulty & Exposure Count */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="font-serif text-xl font-bold text-[var(--text-primary)]">
              آرشیو کامل سوالات و سوابق پاسخ
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
              نمایش {formatPersianNumber(pagedQuestions.length)} ردیف در این صفحه (مجموع منطبق:{' '}
              {formatPersianNumber(filteredQuestions.length)} از {formatPersianNumber(questions.length)} سوال فعال)
            </p>
          </div>

          {/* Direct Code Jump Box */}
          <form onSubmit={(e) => handleJumpByCode(e, 'inspect')} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={codeJumpInput}
              onChange={(e) => {
                setCodeJumpInput(e.target.value);
                if (codeJumpError) setCodeJumpError(null);
              }}
              placeholder="DN-0012 یا ۱۲"
              aria-label="پرش سریع با کد اختصاصی سوال"
              className="h-9 w-36 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-mono text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)] placeholder:font-sans"
            />
            <button
              type="submit"
              className="h-9 px-3 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              پرش با کد
            </button>
            <button
              type="button"
              onClick={(e) => handleJumpByCode(e, 'quiz')}
              className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
            >
              شروع تمرین
            </button>
          </form>
        </div>

        {codeJumpError && (
          <div className="mt-3 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2 text-xs text-[var(--danger-text)]">
            {codeJumpError}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="جستجو با کد، متن سوال یا منبع..."
              className="h-9 w-60 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-9 pl-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--accent-ink)]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as QuestionCategory | 'ALL');
              setCurrentPage(1);
            }}
            aria-label="فیلتر دسته در آرشیو"
            className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] cursor-pointer"
          >
            <option value="ALL">همه موضوعات</option>
            {Object.values(QuestionCategory).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={difficultyFilter}
            onChange={(e) => {
              setDifficultyFilter(e.target.value as DifficultyLevel | 'ALL');
              setCurrentPage(1);
            }}
            aria-label="فیلتر سطح سختی در آرشیو"
            className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] cursor-pointer"
          >
            <option value="ALL">همه ۱۰ سطح سختی</option>
            {DIFFICULTY_LEVELS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.shortLabel} · {d.tierTitle} ({formatPersianNumber(d.basePoints)} امتیاز)
              </option>
            ))}
          </select>

          <select
            value={originFilter}
            onChange={(e) => {
              setOriginFilter(e.target.value as QuestionOrigin | 'ALL');
              setCurrentPage(1);
            }}
            aria-label="فیلتر نحوه ورود سوال"
            className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] cursor-pointer"
          >
            <option value="ALL">همه روش‌های گردآوری</option>
            {Object.values(QuestionOrigin).map((org) => (
              <option key={org} value={org}>
                {ORIGIN_LABEL[org]}
              </option>
            ))}
          </select>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
            aria-label="تعداد ردیف در هر صفحه"
            className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] cursor-pointer mr-auto"
          >
            <option value={50}>۵۰ ردیف در صفحه</option>
            <option value={100}>۱۰۰ ردیف در صفحه</option>
            <option value={200}>۲۰۰ ردیف در صفحه</option>
          </select>
        </div>

        {/* Mobile stacked cards for question catalog */}
        <div className="md:hidden mt-4 space-y-3">
          {pagedQuestions.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-10 text-center text-sm text-[var(--text-muted)]">
              سوالی با این فیلترها یافت نشد.
            </div>
          ) : (
            pagedQuestions.map((q) => {
              const lastAns = q.answerHistory[0];
              const diffMeta = getDifficultyMeta(q.difficulty);
              return (
                <article
                  key={q.id}
                  data-difficulty-level={diffMeta.level}
                  className="diff-card-accent rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--card-shadow)] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <QuestionCodeBadge code={q.code} compact={true} />
                      <span className="text-[var(--text-secondary)] font-medium">{q.category}</span>
                    </div>
                    <DifficultyBadge
                      difficulty={q.difficulty}
                      showPoints={true}
                      showTierTitle={false}
                      compact={true}
                    />
                  </div>
                  <p className="font-medium text-sm text-[var(--text-primary)] leading-7">
                    <MathRichText text={q.questionText} />
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>منبع: {q.sourceName} · نمایش {formatPersianNumber(q.shownCount)} بار</span>
                    {lastAns && (
                      <span className={lastAns.isCorrect ? 'text-[var(--success-ink)] font-medium' : 'text-[var(--danger-ink)] font-medium'}>
                        {lastAns.isCorrect ? 'آخرین پاسخ: درست' : 'آخرین پاسخ: نادرست'}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      onClick={() => setInspectingQuestion(q)}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>سابقه</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingQuestion(q)}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>تصحیح</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPracticeSingleQuestion(q)}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-ink)] cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>پرسش</span>
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <div className="hidden md:block mt-4 overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--card-shadow)]">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]">
                <th className="py-3 px-4 font-semibold whitespace-nowrap">کد</th>
                <th className="py-3 px-4 font-semibold">پرسش و منبع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">موضوع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">سختی و امتیاز</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">تعداد نمایش</th>
                <th className="py-3 px-4 font-semibold">آخرین پاسخ ثبت‌شده شما</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {pagedQuestions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[var(--text-muted)]">
                    سوالی با این فیلترها یافت نشد.
                  </td>
                </tr>
              ) : (
                pagedQuestions.map((q) => {
                  const lastAns = q.answerHistory[0];
                  const diffMeta = getDifficultyMeta(q.difficulty);
                  return (
                    <tr
                      key={q.id}
                      data-difficulty-level={diffMeta.level}
                      className="diff-row-accent hover:bg-[var(--bg-input)] transition-colors"
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap align-top">
                        <QuestionCodeBadge code={q.code} compact={true} />
                      </td>
                      <td className="py-3.5 px-4 max-w-md">
                        <p className="font-medium text-sm text-[var(--text-primary)] line-clamp-2 leading-relaxed">
                          <MathRichText text={q.questionText} />
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <span>منبع: {q.sourceName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{q.curatedBy || ORIGIN_LABEL[q.origin]}</span>
                          {q.media && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--accent-ink)] font-medium">
                                {[
                                  q.media.formulaLatex ? 'فرمول' : '',
                                  q.media.imageUrl ? 'شکل' : '',
                                  q.media.chart ? 'نمودار' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' / ')}
                              </span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-[var(--text-secondary)]">
                        {q.category}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <DifficultyBadge
                          difficulty={q.difficulty}
                          showPoints={true}
                          showTierTitle={false}
                          compact={true}
                        />
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap tabular-nums font-semibold text-[var(--text-primary)]">
                        {formatPersianNumber(q.shownCount)} بار
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        {!lastAns ? (
                          <span className="text-[var(--text-muted)]">هنوز پاسخ داده‌نشده</span>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              {lastAns.isCorrect ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success-ink)] shrink-0" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-[var(--danger-ink)] shrink-0" />
                              )}
                              <span
                                className={`font-medium truncate max-w-[180px] ${
                                  lastAns.isCorrect
                                    ? 'text-[var(--success-ink)]'
                                    : 'text-[var(--danger-ink)]'
                                }`}
                              >
                                {q.options[lastAns.selectedIndex] ?? '—'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {formatPersianDate(lastAns.answeredAt)} (مجموع{' '}
                              {formatPersianNumber(q.answerHistory.length)})
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectingQuestion(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            title="مشاهده جزئیات و تاریخچه"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>سابقه</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingQuestion(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                            title="تصحیح سوال یا پاسخ"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>تصحیح</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onPracticeSingleQuestion(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium hover:opacity-85 cursor-pointer"
                            title="تمرین این سوال"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>پرسش</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)] tabular-nums">
            <span>
              صفحه {formatPersianNumber(safePage)} از {formatPersianNumber(totalPages)} ({formatPersianNumber(filteredQuestions.length)} سوال منطبق)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage(1)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                اول
              </button>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                قبلی
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                بعدی
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage(totalPages)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                آخر
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Question Detail & Full History Modal */}
      {inspectingQuestion && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--surface-overlay)] backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            data-difficulty-level={getDifficultyMeta(inspectingQuestion.difficulty).level}
            className="diff-card-accent w-full max-w-2xl max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 pb-safe shadow-[var(--popover-shadow)]"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
              <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                {inspectingQuestion.code && (
                  <QuestionCodeBadge
                    code={inspectingQuestion.code}
                    showCopyLink={true}
                  />
                )}
                <span className="font-semibold text-[var(--accent-ink)]">
                  {inspectingQuestion.category}
                </span>
                <DifficultyBadge
                  difficulty={inspectingQuestion.difficulty}
                  showPoints={true}
                  showMeter={true}
                  compact={true}
                />
                <span className="tabular-nums">
                  تعداد نمایش: {formatPersianNumber(inspectingQuestion.shownCount)} بار
                </span>
                {inspectingQuestion.legacyCodes && inspectingQuestion.legacyCodes.length > 0 && (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    کدهای ادغام‌شده:{' '}
                    <span dir="ltr" className="font-mono">
                      {inspectingQuestion.legacyCodes.join(', ')}
                    </span>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectingQuestion(null)}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="بستن جزئیات"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <h3 className="mt-4 font-serif text-lg font-bold text-[var(--text-primary)] leading-relaxed">
              <MathRichText text={inspectingQuestion.questionText} />
            </h3>

            <QuestionVisuals media={inspectingQuestion.media} compact={true} />

            <ul className="mt-4 space-y-2">
              {inspectingQuestion.options.map((opt, idx) => (
                <li
                  key={idx}
                  className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm ${
                    idx === inspectingQuestion.correctIndex
                      ? 'border-[var(--success)] bg-[var(--success-soft)] text-[var(--success-text)] font-medium'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>
                    <MathRichText text={opt} />
                  </span>
                  {idx === inspectingQuestion.correctIndex && (
                    <span className="text-xs font-semibold text-[var(--success-ink)]">
                      گزینه صحیح
                    </span>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] text-sm text-[var(--text-secondary)] leading-relaxed">
              <p className="text-xs font-semibold text-[var(--text-muted)] mb-1">توضیح دانشنامه‌ای:</p>
              <p>
                <MathRichText text={inspectingQuestion.explanation} />
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                <span>منبع: {inspectingQuestion.sourceName}</span>
                {sanitizeHttpUrl(inspectingQuestion.sourceUrl) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={sanitizeHttpUrl(inspectingQuestion.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                    >
                      <span>لینک منبع</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </>
                )}
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[var(--border-hairline)]">
              {(() => {
                const modalHistory = profileHistory
                  ? profileHistory.filter((h) => h.questionId === inspectingQuestion.id)
                  : inspectingQuestion.answerHistory;
                return (
                  <>
                    <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-2">
                      تاریخچه پاسخ‌های شما ({formatPersianNumber(modalHistory.length)})
                    </h4>
                    {modalHistory.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        تاکنون پاسخی از این پروفایل برای این سوال ثبت نشده است.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {modalHistory.map((h) => (
                          <div
                            key={h.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs"
                          >
                            <span className="text-[var(--text-secondary)]">
                              انتخاب:{' '}
                              <strong className="text-[var(--text-primary)]">
                                {inspectingQuestion.options[h.selectedIndex] ?? '—'}
                              </strong>
                            </span>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-[var(--text-muted)]">
                          {formatPersianDate(h.answeredAt)}
                        </span>
                        <span
                          className={
                            h.isCorrect
                              ? 'font-semibold text-[var(--success-ink)]'
                              : 'font-semibold text-[var(--danger-ink)]'
                          }
                        >
                          {h.isCorrect
                            ? `درست (+${formatPersianNumber(h.pointsEarned)})`
                            : 'نادرست'}
                        </span>
                      </div>
                    </div>
                  ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="mt-6 pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={async () => {
                  await onDeleteQuestion(inspectingQuestion.id);
                  setInspectingQuestion(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--danger-ink)] hover:bg-[var(--danger-soft)] rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>حذف از بانک سوالات</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectingQuestion;
                    setInspectingQuestion(null);
                    setEditingQuestion(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] rounded-lg hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>تصحیح سوال/پاسخ</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectingQuestion;
                    setInspectingQuestion(null);
                    onPracticeSingleQuestion(target);
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  پاسخ مجدد به این سوال
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editingQuestion && (
        <QuestionEditorModal
          question={editingQuestion}
          existingQuestions={questions}
          onClose={() => setEditingQuestion(null)}
          onSave={onCorrectQuestion}
        />
      )}
    </div>
  );
};
