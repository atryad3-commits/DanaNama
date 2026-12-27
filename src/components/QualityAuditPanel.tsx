import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Pencil,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {KnowledgeQuestion, QuestionCategory} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';
import {scanBankQuality} from '../utils/questionQuality';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {MathRichText} from './QuestionVisuals';

type AuditFilter = 'ALL' | 'blank' | 'math' | 'options' | 'explanation' | 'structure';

interface QualityAuditPanelProps {
  questions: KnowledgeQuestion[];
  onEditQuestion?: (question: KnowledgeQuestion) => void;
  onDeleteQuestionsBulk?: (questionIds: string[]) => Promise<number>;
}

const PAGE_SIZE = 30;

export const QualityAuditPanel: React.FC<QualityAuditPanelProps> = ({
  questions,
  onEditQuestion,
  onDeleteQuestionsBulk,
}) => {
  const [filter, setFilter] = useState<AuditFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const audit = useMemo(() => scanBankQuality(questions), [questions]);

  const filteredItems = useMemo(() => {
    return audit.flaggedItems.filter(({question, evaluation}) => {
      if (categoryFilter !== 'ALL' && question.category !== categoryFilter) return false;
      if (filter === 'ALL') return true;
      const codes = new Set(evaluation.issues.map((i) => i.code));
      if (filter === 'blank') return codes.has('BLANK_PLACEHOLDER');
      if (filter === 'math') return codes.has('MATH_NON_CONCEPTUAL');
      if (filter === 'options') {
        return (
          codes.has('OPTIONS_COUNT_INVALID') ||
          codes.has('OPTION_EMPTY') ||
          codes.has('OPTIONS_DUPLICATE') ||
          codes.has('OPTIONS_IMBALANCED') ||
          codes.has('OPTION_NONSENSICAL') ||
          codes.has('CORRECT_INDEX_INVALID')
        );
      }
      if (filter === 'explanation') return codes.has('EXPLANATION_WEAK');
      if (filter === 'structure') {
        return (
          codes.has('STEM_TOO_SHORT') ||
          codes.has('STEM_UNFINISHED') ||
          codes.has('RAW_HTML_OR_GARBAGE')
        );
      }
      return true;
    });
  }, [audit.flaggedItems, filter, categoryFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredItems.slice(start, start + PAGE_SIZE);
  }, [filteredItems, safePage]);

  const toggleSelect = (id: string) => {
    setConfirmingDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setConfirmingDelete(false);
    setSelectedIds(new Set(filteredItems.map((entry) => entry.question.id)));
  };

  const selectAllBlanks = () => {
    setConfirmingDelete(false);
    setFilter('blank');
    setPage(1);
    const ids = audit.flaggedItems
      .filter((entry) => entry.evaluation.issues.some((i) => i.code === 'BLANK_PLACEHOLDER'))
      .map((entry) => entry.question.id);
    setSelectedIds(new Set(ids));
  };

  const clearSelection = () => {
    setConfirmingDelete(false);
    setSelectedIds(new Set());
  };

  const executeBulkDelete = async (ids: string[]) => {
    if (!onDeleteQuestionsBulk || ids.length === 0) return;
    setIsDeleting(true);
    setStatusMessage(null);
    try {
      const removed = await onDeleteQuestionsBulk(ids);
      setSelectedIds(new Set());
      setConfirmingDelete(false);
      setStatusMessage(
        `${formatPersianNumber(removed)} سوال دارای مشکل با حذف نرم از فهرست فعال پاکسازی شد.`
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'خطا در پاکسازی سوالات انتخاب‌شده.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 md:p-8 space-y-6 shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
        <div>
          <h2 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>پایش کیفیت و پاکسازی سوالات جای‌خالی و ضعیف</span>
          </h2>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed max-w-2xl">
            تمام سوالات موجود در بانک با همان قوانین سخت‌گیرانه دروازه کیفیت بررسی می‌شوند تا موارد دارای جای‌خالی (<span dir="ltr">___</span>)، سوالات غیرمفهومی ریاضیات، گزینه‌های تکراری یا نامتعادل و توضیحات ناقص را به‌سرعت اصلاح یا حذف نرم کنید.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {audit.blankCount > 0 && onDeleteQuestionsBulk && (
            <button
              type="button"
              onClick={selectAllBlanks}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--danger-text)] hover:opacity-90 cursor-pointer whitespace-nowrap"
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>انتخاب همه جای‌خالی‌ها ({formatPersianNumber(audit.blankCount)})</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5">
          <span className="text-[var(--text-muted)] block">کل بررسی‌شده</span>
          <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(audit.totalScanned)}
          </strong>
        </div>
        <div className="rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2.5">
          <span className="text-[var(--success-text)] block">استاندارد و سالم</span>
          <strong className="mt-1 block text-base font-bold text-[var(--success-ink)] tabular-nums">
            {formatPersianNumber(audit.cleanCount)}
          </strong>
        </div>
        <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5">
          <span className="text-[var(--danger-text)] block">جای‌خالی / ناقص</span>
          <strong className="mt-1 block text-base font-bold text-[var(--danger-text)] tabular-nums">
            {formatPersianNumber(audit.blankCount)}
          </strong>
        </div>
        <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5">
          <span className="text-[var(--warning-text)] block">ریاضی غیرمفهومی</span>
          <strong className="mt-1 block text-base font-bold text-[var(--warning-text)] tabular-nums">
            {formatPersianNumber(audit.mathCount)}
          </strong>
        </div>
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
          <span className="text-[var(--text-secondary)] block">گزینه مشکل‌دار</span>
          <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(audit.optionsCount)}
          </strong>
        </div>
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
          <span className="text-[var(--text-secondary)] block">توضیح ناکافی</span>
          <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(audit.explanationCount)}
          </strong>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success-text)]">
          {statusMessage}
        </div>
      )}

      {audit.flaggedCount === 0 ? (
        <div className="rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)]/50 p-10 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-[var(--success-ink)] mx-auto" aria-hidden="true" />
          <h3 className="font-serif text-base font-bold text-[var(--text-primary)]">
            بانک سوالات کاملاً پاک و استاندارد است!
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            هیچ سوال جای‌خالی، گزینه تکراری یا مورد غیرمفهومی در بین {formatPersianNumber(audit.totalScanned)} سوال فعال پیدا نشد.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)]">
              {(
                [
                  ['ALL', 'همه ایرادها', audit.flaggedCount],
                  ['blank', 'جای‌خالی', audit.blankCount],
                  ['math', 'ریاضی ضعیف', audit.mathCount],
                  ['options', 'گزینه‌ها', audit.optionsCount],
                  ['explanation', 'توضیح ناقص', audit.explanationCount],
                  ['structure', 'ساختار', audit.structureCount],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setFilter(key);
                    setPage(1);
                    setConfirmingDelete(false);
                  }}
                  className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    filter === key
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label} ({formatPersianNumber(count)})
                </button>
              ))}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as QuestionCategory | 'ALL');
                setPage(1);
              }}
              aria-label="فیلتر دسته‌بندی در پایش کیفیت"
              className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">همه دسته‌بندی‌ها</option>
              {Object.values(QuestionCategory).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Selection & Safe Bulk Soft-Delete Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={selectAllVisible}
                disabled={filteredItems.length === 0}
                className="min-h-[34px] px-3 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
              >
                انتخاب همه موارد فیلتر ({formatPersianNumber(filteredItems.length)})
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={clearSelection}
                  className="min-h-[34px] px-3 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  لغو انتخاب ({formatPersianNumber(selectedIds.size)})
                </button>
              )}
            </div>

            {onDeleteQuestionsBulk && selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {!confirmingDelete ? (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setConfirmingDelete(true)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-1.5 font-semibold text-[var(--danger-text)] hover:opacity-90 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>حذف نرم {formatPersianNumber(selectedIds.size)} سوال</span>
                  </button>
                ) : (
                  <>
                    <span className="text-[var(--danger-text)] font-medium">
                      مطمئنید؟ ({formatPersianNumber(selectedIds.size)} مورد)
                    </span>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void executeBulkDelete(Array.from(selectedIds))}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--danger)] px-3.5 py-1.5 font-semibold text-white hover:opacity-90 disabled:opacity-60 cursor-pointer"
                    >
                      {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                      <span>تایید پاکسازی</span>
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmingDelete(false)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer"
                    >
                      انصراف
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Mobile Card Layout */}
          <div className="md:hidden space-y-2.5">
            {pagedItems.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                موردی در این فیلتر یافت نشد.
              </p>
            ) : (
              pagedItems.map(({question, evaluation}) => {
                const checked = selectedIds.has(question.id);
                return (
                  <article
                    key={question.id}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelect(question.id)}
                          aria-label={`انتخاب سوال ${question.code}`}
                          className="h-4 w-4 accent-[var(--accent)] rounded"
                        />
                        {question.code && (
                          <QuestionCodeBadge code={question.code} compact={true} interactive={false} />
                        )}
                      </label>
                      <span className="tabular-nums text-[11px] font-semibold text-[var(--text-secondary)]">
                        امتیاز کیفیت: {formatPersianNumber(evaluation.score)}٪
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--text-primary)] leading-6 whitespace-pre-line">
                      <MathRichText text={question.questionText} />
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>{question.category}</span>
                      <span aria-hidden="true">·</span>
                      <DifficultyBadge
                        difficulty={question.difficulty}
                        showPoints={false}
                        showTierTitle={false}
                        compact={true}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {evaluation.issues.map((iss, idx) => (
                        <span
                          key={idx}
                          className={`rounded-md border px-2 py-0.5 text-[11px] ${
                            iss.severity === 'error'
                              ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                              : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                          }`}
                        >
                          {iss.label}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      {onEditQuestion && (
                        <button
                          type="button"
                          onClick={() => onEditQuestion(question)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>اصلاح</span>
                        </button>
                      )}
                      {onDeleteQuestionsBulk && (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void executeBulkDelete([question.id])}
                          className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--danger-text)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Desktop Table Layout */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3 w-10 text-center">انتخاب</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">کد</th>
                  <th className="py-2.5 px-3">متن سوال</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">دسته</th>
                  <th className="py-2.5 px-3">ایرادهای شناسایی‌شده</th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-center">کیفیت</th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {pagedItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[var(--text-muted)]">
                      موردی در این فیلتر یافت نشد.
                    </td>
                  </tr>
                ) : (
                  pagedItems.map(({question, evaluation}) => {
                    const checked = selectedIds.has(question.id);
                    return (
                      <tr key={question.id} className="hover:bg-[var(--bg-input)] align-top">
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(question.id)}
                            aria-label={`انتخاب سوال ${question.code}`}
                            className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {question.code && (
                            <QuestionCodeBadge code={question.code} compact={true} interactive={false} />
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-md">
                          <p className="text-[var(--text-primary)] font-medium leading-relaxed line-clamp-2 whitespace-pre-line">
                            <MathRichText text={question.questionText} />
                          </p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[var(--text-secondary)]">
                          {question.category}
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="flex flex-wrap gap-1.5">
                            {evaluation.issues.map((iss, idx) => (
                              <span
                                key={idx}
                                title={iss.message}
                                className={`rounded-md border px-2 py-0.5 text-[11px] ${
                                  iss.severity === 'error'
                                    ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                                    : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                                }`}
                              >
                                {iss.label}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-center tabular-nums font-semibold">
                          {formatPersianNumber(evaluation.score)}٪
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            {onEditQuestion && (
                              <button
                                type="button"
                                onClick={() => onEditQuestion(question)}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                <span>اصلاح</span>
                              </button>
                            )}
                            {onDeleteQuestionsBulk && (
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void executeBulkDelete([question.id])}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--danger-text)] hover:opacity-90 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>حذف</span>
                              </button>
                            )}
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
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)] tabular-nums">
              <span>
                صفحه {formatPersianNumber(safePage)} از {formatPersianNumber(totalPages)} ({formatPersianNumber(filteredItems.length)} مورد)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                >
                  صفحه قبل
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                >
                  صفحه بعد
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
