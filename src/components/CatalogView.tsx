import React, {useMemo, useState} from 'react';
import {
  BarChart3,
  CheckCircle2,
  ExternalLink,
  Eye,
  Pencil,
  Play,
  Search,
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
  onStartFilteredQuiz: (category: QuestionCategory | 'ALL', difficulty: DifficultyLevel | 'ALL') => void;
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
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [originFilter, setOriginFilter] = useState<QuestionOrigin | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectingQuestion, setInspectingQuestion] = useState<KnowledgeQuestion | null>(null);
  const [editingQuestion, setEditingQuestion] = useState<KnowledgeQuestion | null>(null);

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
    <div className="mx-auto max-w-[1200px] px-6 py-8 space-y-10">
      {/* Categorized Overview (Topic OR Difficulty) */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#E5E0D5]">
          <div>
            <h1 className="font-serif text-2xl font-bold text-[#1C1917]">
              دسته‌بندی سوالات بر اساس موضوع و سطح سختی
            </h1>
            <p className="mt-1 text-sm text-[#57534E]">
              مرور بانک دانستنی‌ها بر پایه حوزه دانشی یا درجه دشواری و شروع آزمون هدفمند
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#F3EFE7] rounded-lg border border-[#E5E0D5]">
              <button
                type="button"
                onClick={() => setGroupMode('category')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'category'
                    ? 'bg-white text-[#1C1917] shadow-sm'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                بر اساس موضوع ({formatPersianNumber(8)})
              </button>
              <button
                type="button"
                onClick={() => setGroupMode('difficulty')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'difficulty'
                    ? 'bg-white text-[#1C1917] shadow-sm'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                بر اساس سختی ({formatPersianNumber(3)})
              </button>
            </div>

            <button
              type="button"
              onClick={() => onStartFilteredQuiz('ALL', 'ALL')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A8A] rounded-lg hover:bg-[#172E6E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>آزمون از همه</span>
            </button>
          </div>
        </div>

        {groupMode === 'category' ? (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {categorySummaries.map((item) => {
              const isSelected = categoryFilter === item.category;
              return (
                <div
                  key={item.category}
                  className={`rounded-xl border p-5 transition-colors flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#1E3A8A] bg-white'
                      : 'border-[#E5E0D5] bg-white hover:border-[#1E3A8A]/40'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#78716C] tabular-nums">
                      <span>{formatPersianNumber(item.total)} سوال</span>
                      <span>
                        {item.accuracy !== null
                          ? `دقت ${formatPersianNumber(item.accuracy)}٪`
                          : 'بدون پاسخ'}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-base font-bold text-[#1C1917]">
                      {item.category}
                    </h2>
                    <p className="mt-1 text-xs text-[#57534E] tabular-nums">
                      {formatPersianNumber(item.unseen)} سوال دیده‌نشده
                    </p>
                  </div>

                  <div className="mt-5 pt-3 border-t border-[#F3EFE7] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setCategoryFilter(isSelected ? 'ALL' : item.category)}
                      className="text-xs font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer whitespace-nowrap"
                    >
                      {isSelected ? 'نمایش همه در جدول' : 'فهرست سوالات'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFilteredQuiz(item.category, 'ALL')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>آزمون</span>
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
                  className={`rounded-xl border p-6 transition-colors flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#1E3A8A] bg-white'
                      : 'border-[#E5E0D5] bg-white hover:border-[#1E3A8A]/40'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#78716C] tabular-nums">
                      <span>{formatPersianNumber(item.total)} سوال</span>
                      <span>
                        {item.accuracy !== null
                          ? `دقت ${formatPersianNumber(item.accuracy)}٪`
                          : 'بدون پاسخ'}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-xl font-bold text-[#1C1917]">
                      سطح {item.difficulty}
                    </h2>
                    <p className="mt-1.5 text-xs text-[#57534E] leading-relaxed">
                      {DIFFICULTY_DESC[item.difficulty]}
                    </p>
                    <p className="mt-2 text-xs text-[#57534E] tabular-nums">
                      {formatPersianNumber(item.unseen)} سوال دیده‌نشده
                    </p>
                  </div>

                  <div className="mt-5 pt-4 border-t border-[#F3EFE7] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setDifficultyFilter(isSelected ? 'ALL' : item.difficulty)}
                      className="text-xs font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer whitespace-nowrap"
                    >
                      {isSelected ? 'نمایش همه در جدول' : 'مشاهده سوالات این سطح'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartFilteredQuiz('ALL', item.difficulty)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer whitespace-nowrap"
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
        <div className="lg:col-span-7 rounded-xl border border-[#E5E0D5] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E0D5]">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
              <h2 className="font-serif text-base font-bold text-[#1C1917]">
                روند پاسخ‌گویی ۷ روز گذشته
              </h2>
            </div>
            <span className="text-xs text-[#57534E] tabular-nums">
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
                  <span className="text-[11px] font-medium text-[#57534E] tabular-nums">
                    {formatPersianNumber(day.total)}
                  </span>
                  <div className="w-full max-w-[30px] flex-1 flex items-end bg-[#F3EFE7] rounded-md overflow-hidden">
                    <div
                      className="w-full bg-[#1E3A8A]/25 relative transition-all duration-200 rounded-t-md"
                      style={{height: `${day.total > 0 ? Math.max(8, totalPct) : 0}%`}}
                    >
                      <div
                        className="absolute bottom-0 inset-x-0 bg-[#15803D] rounded-t-md"
                        style={{
                          height:
                            totalPct > 0 ? `${Math.round((correctPct / totalPct) * 100)}%` : '0%',
                        }}
                      />
                    </div>
                  </div>
                  <span className="text-[11px] text-[#78716C] truncate max-w-full">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-5 text-[11px] text-[#78716C]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#15803D]" aria-hidden="true" />
              <span>پاسخ صحیح</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#1E3A8A]/25" aria-hidden="true" />
              <span>سایر پاسخ‌ها</span>
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#E5E0D5] bg-white p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-serif text-base font-bold text-[#1C1917] pb-3 border-b border-[#E5E0D5]">
              توازن سطح دشواری بانک سوالات
            </h2>
            <div className="mt-4 space-y-3.5">
              {analytics.difficultyDistribution.map((item) => (
                <div key={item.difficulty} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#1C1917]">سطح {item.difficulty}</span>
                    <span className="text-[#57534E] tabular-nums">
                      {formatPersianNumber(item.count)} سوال ({formatPersianNumber(item.percent)}٪)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-md bg-[#F3EFE7] overflow-hidden">
                    <div
                      className="h-full bg-[#1E3A8A] rounded-md transition-all duration-200"
                      style={{width: `${item.percent}%`}}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="mt-4 pt-3 border-t border-[#F3EFE7] text-xs text-[#57534E] tabular-nums">
            سوالات نیازمند مرور هوشمند یا دیده‌نشده:{' '}
            <strong className="text-[#1C1917]">
              {formatPersianNumber(analytics.dueForSmartReviewCount)}
            </strong>{' '}
            مورد
          </p>
        </div>
      </section>

      {/* Searchable Archive Table with Difficulty, Exposure Count & Last Answer */}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E0D5]">
          <div>
            <h2 className="font-serif text-xl font-bold text-[#1C1917]">
              آرشیو کامل سوالات و سوابق پاسخ
            </h2>
            <p className="mt-1 text-xs text-[#57534E] tabular-nums">
              نمایش {formatPersianNumber(filteredQuestions.length)} مورد از{' '}
              {formatPersianNumber(questions.length)} سوال ذخیره‌شده در دیتابیس
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                className="w-4 h-4 text-[#78716C] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو در متن سوال یا منبع..."
                className="h-9 w-56 rounded-lg border border-[#E5E0D5] bg-white pr-9 pl-3 text-xs text-[#1C1917] placeholder:text-[#78716C] focus-visible:outline-2 focus-visible:outline-[#1E3A8A]"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as QuestionCategory | 'ALL')}
              aria-label="فیلتر دسته در آرشیو"
              className="h-9 rounded-lg border border-[#E5E0D5] bg-white px-3 text-xs text-[#1C1917] cursor-pointer"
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
              className="h-9 rounded-lg border border-[#E5E0D5] bg-white px-3 text-xs text-[#1C1917] cursor-pointer"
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
              className="h-9 rounded-lg border border-[#E5E0D5] bg-white px-3 text-xs text-[#1C1917] cursor-pointer"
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

        <div className="mt-4 overflow-x-auto rounded-xl border border-[#E5E0D5] bg-white">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E0D5] bg-[#FBF9F5] text-[#57534E]">
                <th className="py-3 px-4 font-semibold">پرسش و منبع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">موضوع</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">سختی</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">تعداد نمایش</th>
                <th className="py-3 px-4 font-semibold">آخرین پاسخ ثبت‌شده شما</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EFE7]">
              {filteredQuestions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-[#78716C]">
                    سوالی با این فیلترها یافت نشد.
                  </td>
                </tr>
              ) : (
                filteredQuestions.map((q) => {
                  const lastAns = q.answerHistory[0];
                  return (
                    <tr key={q.id} className="hover:bg-[#FBF9F5] transition-colors">
                      <td className="py-3.5 px-4 max-w-md">
                        <p className="font-medium text-sm text-[#1C1917] line-clamp-2 leading-relaxed">
                          {q.questionText}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#78716C]">
                          <span>منبع: {q.sourceName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{q.curatedBy || ORIGIN_LABEL[q.origin]}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-[#44403C]">
                        {q.category}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-[#44403C] font-medium">
                        {q.difficulty}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap tabular-nums font-semibold text-[#1C1917]">
                        {formatPersianNumber(q.shownCount)} بار
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        {!lastAns ? (
                          <span className="text-[#78716C]">هنوز پاسخ داده‌نشده</span>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              {lastAns.isCorrect ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0" />
                              )}
                              <span
                                className={`font-medium truncate max-w-[180px] ${
                                  lastAns.isCorrect ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {q.options[lastAns.selectedIndex] ?? '—'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#78716C] tabular-nums">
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
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#E5E0D5] bg-white text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
                            title="مشاهده جزئیات و تاریخچه"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>سابقه</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingQuestion(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#E5E0D5] bg-white text-[#44403C] hover:bg-[#F3EFE7] cursor-pointer"
                            title="تصحیح سوال یا پاسخ"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>تصحیح</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onPracticeSingleQuestion(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1E3A8A]/10 text-[#1E3A8A] font-medium hover:bg-[#1E3A8A]/20 cursor-pointer"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-[#E5E0D5] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E0D5]">
              <div className="text-xs text-[#57534E] flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#1E3A8A]">{inspectingQuestion.category}</span>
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
                className="p-1 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                aria-label="بستن جزئیات"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <h3 className="mt-4 font-serif text-lg font-bold text-[#1C1917] leading-relaxed">
              {inspectingQuestion.questionText}
            </h3>

            <ul className="mt-4 space-y-2">
              {inspectingQuestion.options.map((opt, idx) => (
                <li
                  key={idx}
                  className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm ${
                    idx === inspectingQuestion.correctIndex
                      ? 'border-[#15803D] bg-[#F0FDF4] text-[#14532D] font-medium'
                      : 'border-[#E5E0D5] bg-[#FBF9F5] text-[#44403C]'
                  }`}
                >
                  <span>{opt}</span>
                  {idx === inspectingQuestion.correctIndex && (
                    <span className="text-xs font-semibold text-[#15803D]">گزینه صحیح</span>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-5 pt-4 border-t border-[#E5E0D5] text-sm text-[#292524] leading-relaxed">
              <p className="text-xs font-semibold text-[#57534E] mb-1">توضیح دانشنامه‌ای:</p>
              <p>{inspectingQuestion.explanation}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                <span>منبع: {inspectingQuestion.sourceName}</span>
                {sanitizeHttpUrl(inspectingQuestion.sourceUrl) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={sanitizeHttpUrl(inspectingQuestion.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#1E3A8A] hover:underline"
                    >
                      <span>لینک منبع</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </>
                )}
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#E5E0D5]">
              <h4 className="text-xs font-semibold text-[#1C1917] mb-2">
                تاریخچه پاسخ‌های شما ({formatPersianNumber(inspectingQuestion.answerHistory.length)})
              </h4>
              {inspectingQuestion.answerHistory.length === 0 ? (
                <p className="text-xs text-[#78716C]">تاکنون پاسخی برای این سوال ثبت نشده است.</p>
              ) : (
                <div className="space-y-2">
                  {inspectingQuestion.answerHistory.map((h) => (
                    <div
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F3EFE7] bg-[#FBF9F5] px-3 py-2 text-xs"
                    >
                      <span className="text-[#44403C]">
                        انتخاب: <strong>{inspectingQuestion.options[h.selectedIndex] ?? '—'}</strong>
                      </span>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-[#78716C]">{formatPersianDate(h.answeredAt)}</span>
                        <span
                          className={
                            h.isCorrect
                              ? 'font-semibold text-[#15803D]'
                              : 'font-semibold text-[#B91C1C]'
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

            <div className="mt-6 pt-4 border-t border-[#E5E0D5] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={async () => {
                  await onDeleteQuestion(inspectingQuestion.id);
                  setInspectingQuestion(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg transition-colors cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#44403C] bg-[#F3EFE7] rounded-lg hover:bg-[#E5E0D5] cursor-pointer"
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
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A8A] rounded-lg hover:bg-[#172E6E] cursor-pointer"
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
