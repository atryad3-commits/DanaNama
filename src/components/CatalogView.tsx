import React, {useMemo, useState} from 'react';
import {
  BarChart3,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  Pencil,
  Play,
  Search,
  Shuffle,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DifficultyLevel,
  KnowledgeQuestion,
  QuestionCategory,
  QuestionOrigin,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {computeKnowledgeAnalytics} from '../utils/analytics';
import {
  formatPersianDate,
  formatPersianNumber,
  sanitizeHttpUrl,
} from '../utils/importExport';
import {QuestionEditorModal} from './QuestionEditorModal';

interface CatalogViewProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  onStartFilteredQuiz: (categories: QuestionCategory[], difficulty: DifficultyLevel | 'ALL') => void;
  onPracticeSingleQuestion: (question: KnowledgeQuestion) => void;
  onCorrectQuestion: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
  onDeleteQuestion: (questionId: string) => Promise<void>;
}

const ORIGIN_LABEL: Record<QuestionOrigin, string> = {
  [QuestionOrigin.Seed]: 'بانک پایه',
  [QuestionOrigin.AutoWeb]: 'گردآوری وب',
  [QuestionOrigin.Manual]: 'افزوده‌شده دستی',
  [QuestionOrigin.Import]: 'ورودی فایل',
};

const DIFFICULTY_DESC: Record<DifficultyLevel, string> = {
  [DifficultyLevel.Easy]: 'اطلاعات پایه و عمومی پرکاربرد (+۱۰ امتیاز)',
  [DifficultyLevel.Medium]: 'دانستنی‌های تحلیلی و موضوعات میانی (+۱۵ امتیاز)',
  [DifficultyLevel.Hard]: 'پرسش‌های تخصصی و جزئیات دقیق (+۲۰ امتیاز)',
};

export const CatalogView: React.FC<CatalogViewProps> = ({
  questions,
  meta,
  onStartFilteredQuiz,
  onPracticeSingleQuestion,
  onCorrectQuestion,
  onDeleteQuestion,
}) => {
  const [groupMode, setGroupMode] = useState<'category' | 'difficulty'>('category');
  const [selectedQuizCategories, setSelectedQuizCategories] = useState<QuestionCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [originFilter, setOriginFilter] = useState<QuestionOrigin | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectingQuestion, setInspectingQuestion] = useState<KnowledgeQuestion | null>(null);
  const [editingQuestion, setEditingQuestion] = useState<KnowledgeQuestion | null>(null);

  const toggleQuizCategory = (cat: QuestionCategory) => {
    setSelectedQuizCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const analytics = useMemo(
    () => computeKnowledgeAnalytics(questions, meta),
    [questions, meta]
  );
  const maxDayTotal = Math.max(1, ...analytics.last7Days.map((d) => d.total));

  const categorySummaries = useMemo(() => {
    return Object.values(QuestionCategory).map((cat) => {
      const items = questions.filter((q) => q.category === cat);
      const unseen = items.filter((q) => q.shownCount === 0).length;
      const totalAnswers = items.reduce((acc, q) => acc + q.answerHistory.length, 0);
      const totalCorrect = items.reduce(
        (acc, q) => acc + q.answerHistory.filter((a) => a.isCorrect).length,
        0
      );
      const accuracy = totalAnswers > 0 ? Math.round((totalCorrect / totalAnswers) * 100) : null;
      return {category: cat, total: items.length, unseen, accuracy};
    });
  }, [questions]);

  const difficultySummaries = useMemo(() => {
    return Object.values(DifficultyLevel).map((diff) => {
      const items = questions.filter((q) => q.difficulty === diff);
      const unseen = items.filter((q) => q.shownCount === 0).length;
      const totalAnswers = items.reduce((acc, q) => acc + q.answerHistory.length, 0);
      const totalCorrect = items.reduce(
        (acc, q) => acc + q.answerHistory.filter((a) => a.isCorrect).length,
        0
      );
      const accuracy = totalAnswers > 0 ? Math.round((totalCorrect / totalAnswers) * 100) : null;
      return {difficulty: diff, total: items.length, unseen, accuracy};
    });
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    return questions.filter((q) => {
      if (categoryFilter !== 'ALL' && q.category !== categoryFilter) return false;
      if (difficultyFilter !== 'ALL' && q.difficulty !== difficultyFilter) return false;
      if (originFilter !== 'ALL' && q.origin !== originFilter) return false;
      if (qLower) {
        const hay = `${q.questionText} ${q.sourceName} ${q.explanation} ${q.options.join(' ')}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [questions, categoryFilter, difficultyFilter, originFilter, searchQuery]);

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 py-8 space-y-10">
      {/* Categorized Overview (Topic OR Difficulty) */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div>
            <h1 className="font-serif text-2xl font-bold text-[var(--text-primary)]">
              دسته‌بندی سوالات بر اساس موضوع و سطح سختی
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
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
                بر اساس سختی ({formatPersianNumber(3)})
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
          <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-5">
            {difficultySummaries.map((item) => {
              const isSelected = difficultyFilter === item.difficulty;
              return (
                <div
                  key={item.difficulty}
                  className={`rounded-xl border p-6 transition-colors flex flex-col justify-between bg-[var(--bg-surface)] shadow-[var(--card-shadow)] ${
                    isSelected
                      ? 'border-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--accent-ink)]/50'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                      <span>{formatPersianNumber(item.total)} سوال</span>
                      <span>
                        {item.accuracy !== null
                          ? `دقت ${formatPersianNumber(item.accuracy)}٪`
                          : 'بدون پاسخ'}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-xl font-bold text-[var(--text-primary)]">
                      سطح {item.difficulty}
                    </h2>
                    <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {DIFFICULTY_DESC[item.difficulty]}
                    </p>
                    <p className="mt-2 text-xs text-[var(--text-secondary)] tabular-nums">
                      {formatPersianNumber(item.unseen)} سوال دیده‌نشده
                    </p>
                  </div>

                  <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setDifficultyFilter(isSelected ? 'ALL' : item.difficulty)}
                      className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                    >
                      {isSelected ? 'نمایش همه در جدول' : 'مشاهده سوالات این سطح'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFilteredQuiz([], item.difficulty)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>شروع آزمون {item.difficulty}</span>
                      <Play className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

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
              توازن سطح دشواری بانک سوالات
            </h2>
            <div className="mt-4 space-y-3.5">
              {analytics.difficultyDistribution.map((item) => (
                <div key={item.difficulty} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--text-primary)]">
                      سطح {item.difficulty}
                    </span>
                    <span className="text-[var(--text-secondary)] tabular-nums">
                      {formatPersianNumber(item.count)} سوال ({formatPersianNumber(item.percent)}٪)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-md bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent)] rounded-md transition-all duration-200"
                      style={{width: `${item.percent}%`}}
                    />
                  </div>
                </div>
              ))}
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

      {/* Searchable Archive Table with Difficulty, Exposure Count & Last Answer */}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="font-serif text-xl font-bold text-[var(--text-primary)]">
              آرشیو کامل سوالات و سوابق پاسخ
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
              نمایش {formatPersianNumber(filteredQuestions.length)} مورد از{' '}
              {formatPersianNumber(questions.length)} سوال ذخیره‌شده در دیتابیس
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو در متن سوال یا منبع..."
                className="h-9 w-56 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-9 pl-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--accent-ink)]"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as QuestionCategory | 'ALL')}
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
              onChange={(e) => setDifficultyFilter(e.target.value as DifficultyLevel | 'ALL')}
              aria-label="فیلتر سطح سختی در آرشیو"
              className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] cursor-pointer"
            >
              <option value="ALL">همه سطوح سختی</option>
              {Object.values(DifficultyLevel).map((d) => (
                <option key={d} value={d}>
                  سطح {d}
                </option>
              ))}
            </select>

            <select
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value as QuestionOrigin | 'ALL')}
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
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--card-shadow)]">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]">
                <th className="py-3 px-4 font-semibold">پرسش و منبع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">موضوع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">سختی</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">تعداد نمایش</th>
                <th className="py-3 px-4 font-semibold">آخرین پاسخ ثبت‌شده شما</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredQuestions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-[var(--text-muted)]">
                    سوالی با این فیلترها یافت نشد.
                  </td>
                </tr>
              ) : (
                filteredQuestions.map((q) => {
                  const lastAns = q.answerHistory[0];
                  return (
                    <tr
                      key={q.id}
                      className="hover:bg-[var(--bg-input)] transition-colors"
                    >
                      <td className="py-3.5 px-4 max-w-md">
                        <p className="font-medium text-sm text-[var(--text-primary)] line-clamp-2 leading-relaxed">
                          {q.questionText}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <span>منبع: {q.sourceName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{q.curatedBy || ORIGIN_LABEL[q.origin]}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-[var(--text-secondary)]">
                        {q.category}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-[var(--text-secondary)] font-medium">
                        {q.difficulty}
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
      </section>

      {/* Question Detail & Full History Modal */}
      {inspectingQuestion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
              <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--accent-ink)]">
                  {inspectingQuestion.category}
                </span>
                <span aria-hidden="true">·</span>
                <span>سطح {inspectingQuestion.difficulty}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  تعداد نمایش: {formatPersianNumber(inspectingQuestion.shownCount)} بار
                </span>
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
              {inspectingQuestion.questionText}
            </h3>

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
                  <span>{opt}</span>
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
              <p>{inspectingQuestion.explanation}</p>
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
              <h4 className="text-xs font-semibold text-[var(--text-primary)] mb-2">
                تاریخچه پاسخ‌های شما ({formatPersianNumber(inspectingQuestion.answerHistory.length)})
              </h4>
              {inspectingQuestion.answerHistory.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  تاکنون پاسخی برای این سوال ثبت نشده است.
                </p>
              ) : (
                <div className="space-y-2">
                  {inspectingQuestion.answerHistory.map((h) => (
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
                          {h.isCorrect ? 'درست' : 'نادرست'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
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
          onClose={() => setEditingQuestion(null)}
          onSave={onCorrectQuestion}
        />
      )}
    </div>
  );
};
