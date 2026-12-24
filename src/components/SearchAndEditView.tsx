import React, {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DifficultyLevel,
  KnowledgeQuestion,
  QuestionCategory,
} from '../types/knowledge';
import {DIFFICULTY_LEVELS} from '../utils/difficulty';
import {formatPersianNumber} from '../utils/importExport';
import {
  buildQuestionSearchIndex,
  type IndexedQuestionSearchEntry,
  SEARCH_FIELD_LABELS,
  searchQuestionsInIndex,
  SearchScope,
  SearchSortMode,
  splitHighlightSegments,
} from '../utils/questionSearch';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {QuestionEditorModal} from './QuestionEditorModal';
import {QuestionVisuals} from './QuestionVisuals';

interface SearchAndEditViewProps {
  questions: KnowledgeQuestion[];
  sharedSearchIndex?: IndexedQuestionSearchEntry[];
  initialQuery?: string;
  onConsumeInitialQuery?: () => void;
  onCorrectQuestion: (
    updated: KnowledgeQuestion,
    recalculatePastAnswers: boolean
  ) => Promise<void>;
  onDeleteQuestion: (questionId: string) => Promise<void>;
  onPracticeSingleQuestion: (question: KnowledgeQuestion) => void;
}

const PAGE_SIZE = 25;

const SCOPE_OPTIONS: Array<{id: SearchScope; label: string}> = [
  {id: 'all', label: 'همه بخش‌ها'},
  {id: 'code', label: 'کد'},
  {id: 'question', label: 'متن سوال'},
  {id: 'options', label: 'گزینه‌ها'},
  {id: 'explanation', label: 'توضیح'},
  {id: 'source', label: 'منبع'},
];

const SORT_OPTIONS: Array<{id: SearchSortMode; label: string}> = [
  {id: 'relevance', label: 'مرتبط‌ترین'},
  {id: 'code-asc', label: 'کد (صعودی)'},
  {id: 'code-desc', label: 'کد (نزولی)'},
  {id: 'updated-desc', label: 'آخرین ویرایش'},
  {id: 'most-mistakes', label: 'بیشترین اشتباه'},
];

const HighlightedText: React.FC<{text: string; query: string}> = ({text, query}) => {
  const segments = useMemo(() => splitHighlightSegments(text, query), [text, query]);
  if (segments.length <= 1 && !segments[0]?.matched) {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.matched ? (
          <mark
            key={idx}
            className="rounded bg-[var(--accent-soft)] text-[var(--text-primary)] px-0.5 font-semibold"
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
};

export const SearchAndEditView: React.FC<SearchAndEditViewProps> = ({
  questions,
  sharedSearchIndex,
  initialQuery = '',
  onConsumeInitialQuery,
  onCorrectQuestion,
  onDeleteQuestion,
  onPracticeSingleQuestion,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<SearchScope>('all');
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [sortMode, setSortMode] = useState<SearchSortMode>('relevance');
  const [currentPage, setCurrentPage] = useState(1);

  const [editingQuestion, setEditingQuestion] = useState<KnowledgeQuestion | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      setCurrentPage(1);
      onConsumeInitialQuery?.();
    }
  }, [initialQuery, onConsumeInitialQuery]);

  const deferredQuery = useDeferredValue(query);

  // Reuse centralized search index from App when supplied (avoids rebuilding on 11k+ banks)
  const localIndex = useMemo(
    () => (sharedSearchIndex ? [] : buildQuestionSearchIndex(questions)),
    [questions, sharedSearchIndex]
  );
  const searchIndex = sharedSearchIndex ?? localIndex;

  const results = useMemo(
    () =>
      searchQuestionsInIndex(searchIndex, deferredQuery, {
        scope,
        category: categoryFilter,
        difficulty: difficultyFilter,
        sort: sortMode,
      }),
    [searchIndex, deferredQuery, scope, categoryFilter, difficultyFilter, sortMode]
  );

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [deferredQuery, scope, categoryFilter, difficultyFilter, sortMode]);

  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return results.slice(start, start + PAGE_SIZE);
  }, [results, safePage]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    scope !== 'all' ||
    categoryFilter !== 'ALL' ||
    difficultyFilter !== 'ALL';

  const handleResetFilters = () => {
    setQuery('');
    setScope('all');
    setCategoryFilter('ALL');
    setDifficultyFilter('ALL');
    setSortMode('relevance');
    setCurrentPage(1);
    inputRef.current?.focus();
  };

  const goToPage = (page: number) => {
    const clamped = Math.min(totalPages, Math.max(1, page));
    setCurrentPage(clamped);
    topRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
  };

  const handleSaveEdit = async (
    updated: KnowledgeQuestion,
    recalculatePastAnswers: boolean
  ) => {
    await onCorrectQuestion(updated, recalculatePastAnswers);
    setEditingQuestion(null);
    setNotice({
      type: 'ok',
      text: `سوال ${updated.code || ''} با موفقیت ویرایش و ذخیره شد.`,
    });
  };

  const handleConfirmDelete = async (q: KnowledgeQuestion) => {
    setDeletingId(q.id);
    setNotice(null);
    try {
      await onDeleteQuestion(q.id);
      setConfirmDeleteId(null);
      setNotice({
        type: 'ok',
        text: `سوال ${q.code || ''} از بانک فعال حذف شد.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در حذف سوال.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div ref={topRef} className="w-full px-4 sm:px-6 lg:px-10 py-6 md:py-8 space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
        <div>
          <h1 className="font-serif text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            جستجو و ویرایش سوالات
          </h1>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
            پیدا کردن سریع سوال با کد اختصاصی یا جستجوی هوشمند فارسی در متن، گزینه‌ها، توضیح و منبع
          </p>
        </div>
        <div className="text-xs text-[var(--text-muted)] tabular-nums flex items-center gap-2">
          <span>کل بانک: {formatPersianNumber(questions.length)} سوال</span>
          <span aria-hidden="true">·</span>
          <span>نتایج: {formatPersianNumber(results.length)} مورد</span>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            notice.type === 'ok'
              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-ink)]'
              : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 opacity-75 hover:opacity-100 cursor-pointer"
            aria-label="بستن پیام"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filter Panel (Single-elevation flat surface) */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute right-3.5 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو با کد اختصاصی (مثلاً DN-0012 یا ۱۲) یا متن، گزینه‌ها، توضیح و منبع..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] pr-10 pl-10 py-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-ink)] transition-colors"
            aria-label="جستجوی سوال بر اساس کد یا متن"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="absolute left-3 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="پاک کردن متن جستجو"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Scope Segmented Control */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="دامنه جستجو"
            className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-subtle)]"
          >
            {SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  scope === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm border border-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as QuestionCategory | 'ALL')}
              aria-label="فیلتر دسته‌بندی"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-ink)]"
            >
              <option value="ALL">همه دسته‌ها</option>
              {Object.values(QuestionCategory).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value as DifficultyLevel | 'ALL')}
              aria-label="فیلتر سطح سختی"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-ink)]"
            >
              <option value="ALL">همه سطوح</option>
              {DIFFICULTY_LEVELS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.value}
                </option>
              ))}
            </select>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SearchSortMode)}
              aria-label="مرتب‌سازی نتایج"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-ink)]"
            >
              {SORT_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>پاک‌سازی فیلترها</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Results Area */}
      {results.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-12 text-center space-y-3">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            سوالی مطابق جستجو و فیلترهای فعلی پیدا نشد.
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            املای عبارت را بررسی کنید، دامنه جستجو را روی «همه بخش‌ها» بگذارید یا فقط عدد کد سوال را وارد کنید.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>نمایش همه سوالات</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums px-1">
            <span>
              نمایش {formatPersianNumber((safePage - 1) * PAGE_SIZE + 1)} تا{' '}
              {formatPersianNumber(Math.min(safePage * PAGE_SIZE, results.length))} از{' '}
              {formatPersianNumber(results.length)} نتیجه
            </span>
            <span>صفحه {formatPersianNumber(safePage)} از {formatPersianNumber(totalPages)}</span>
          </div>

          <div className="space-y-3">
            {pageItems.map((item) => {
              const q = item.question;
              const isConfirmingDelete = confirmDeleteId === q.id;
              const isDeletingThis = deletingId === q.id;
              const hasMedia = Boolean(q.media?.formulaLatex || q.media?.imageUrl || q.media?.chart);

              return (
                <article
                  key={q.id}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4 transition-colors hover:border-[var(--border-strong,var(--border-hairline))]"
                >
                  {/* Unboxed Metadata Line */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                      {q.code && (
                        <QuestionCodeBadge code={q.code} compact={true} showCopyLink={false} />
                      )}
                      <span>{q.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{q.difficulty}</span>
                      {q.sourceName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--text-secondary)]">
                            <HighlightedText text={q.sourceName} query={deferredQuery} />
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatPersianNumber(q.shownCount)} نمایش
                      </span>
                      {q.legacyCodes && q.legacyCodes.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px]" dir="ltr">
                            قبلی: {q.legacyCodes.join(', ')}
                          </span>
                        </>
                      )}
                    </div>

                    {item.matchedFields.length > 0 && (
                      <div className="text-[11px] text-[var(--text-muted)]">
                        تطابق در:{' '}
                        <span className="text-[var(--text-secondary)] font-medium">
                          {item.matchedFields.map((f) => SEARCH_FIELD_LABELS[f]).join('، ')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Question Stem */}
                  <h2 className="text-[15px] leading-7 font-semibold text-[var(--text-primary)]">
                    <HighlightedText text={q.questionText} query={deferredQuery} />
                  </h2>

                  {/* Visuals Preview (Formula / Image / Chart) */}
                  {hasMedia && (
                    <div className="pt-1">
                      <QuestionVisuals media={q.media} />
                    </div>
                  )}

                  {/* Options Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                    {q.options.map((opt, idx) => {
                      const isCorrect = idx === q.correctIndex;
                      return (
                        <div
                          key={idx}
                          className={`flex items-start gap-2 rounded-lg border px-3 py-2 leading-5 ${
                            isCorrect
                              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--text-primary)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[var(--text-secondary)]'
                          }`}
                        >
                          <span className="font-semibold tabular-nums shrink-0 mt-0.5 text-[var(--text-muted)]">
                            {formatPersianNumber(idx + 1)}.
                          </span>
                          <span className="flex-1">
                            <HighlightedText text={opt} query={deferredQuery} />
                          </span>
                          {isCorrect && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--success-ink)] shrink-0">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>صحیح</span>
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Explanation Preview */}
                  {q.explanation && (
                    <p className="text-xs leading-6 text-[var(--text-secondary)] line-clamp-2 border-t border-[var(--border-hairline)] pt-3">
                      <span className="font-semibold text-[var(--text-primary)]">توضیح: </span>
                      <HighlightedText text={q.explanation} query={deferredQuery} />
                    </p>
                  )}

                  {/* Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingQuestion(q)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>ویرایش</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onPracticeSingleQuestion(q)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                        <span>آزمون تکی</span>
                      </button>

                      {q.code && (
                        <QuestionCodeBadge
                          code={q.code}
                          compact={false}
                          showCopyLink={true}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isConfirmingDelete ? (
                        <>
                          <span className="text-xs text-[var(--danger-text)] font-medium">
                            حذف شود؟
                          </span>
                          <button
                            type="button"
                            disabled={isDeletingThis}
                            onClick={() => void handleConfirmDelete(q)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <span>{isDeletingThis ? 'در حال حذف...' : 'تأیید حذف'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isDeletingThis}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            انصراف
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(q.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--danger-ink)] hover:border-[var(--danger-border)] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <nav
              aria-label="صفحه‌بندی نتایج جستجو"
              className="flex flex-wrap items-center justify-center gap-2 pt-3"
            >
              <button
                type="button"
                disabled={safePage === 1}
                onClick={() => goToPage(1)}
                className="p-2 rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                aria-label="صفحه اول"
              >
                <ChevronsRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={safePage === 1}
                onClick={() => goToPage(safePage - 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>قبلی</span>
              </button>
              <span className="px-3 text-xs text-[var(--text-primary)] tabular-nums font-medium">
                {formatPersianNumber(safePage)} / {formatPersianNumber(totalPages)}
              </span>
              <button
                type="button"
                disabled={safePage === totalPages}
                onClick={() => goToPage(safePage + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                <span>بعدی</span>
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={safePage === totalPages}
                onClick={() => goToPage(totalPages)}
                className="p-2 rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                aria-label="صفحه آخر"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
            </nav>
          )}
        </div>
      )}

      {/* Question Editor Modal */}
      {editingQuestion && (
        <QuestionEditorModal
          question={editingQuestion}
          existingQuestions={questions}
          onClose={() => setEditingQuestion(null)}
          onSave={handleSaveEdit}
        />
      )}
    </div>
  );
};
