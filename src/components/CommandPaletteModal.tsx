import React, {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  FolderOpen,
  Globe,
  Home,
  LogOut,
  Moon,
  Network,
  Pencil,
  Play,
  Printer,
  RotateCcw,
  Search,
  Sun,
  User,
  X,
} from 'lucide-react';
import {motion} from 'motion/react';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {DifficultyLevel, KnowledgeQuestion, QuestionCategory} from '../types/knowledge';
import {getDifficultyMeta} from '../utils/difficulty';
import {formatPersianNumber} from '../utils/importExport';
import {
  buildQuestionSearchIndex,
  type IndexedQuestionSearchEntry,
  SEARCH_FIELD_LABELS,
  searchQuestionsInIndex,
} from '../utils/questionSearch';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';

interface CommandPaletteModalProps {
  questions: KnowledgeQuestion[];
  sharedSearchIndex?: IndexedQuestionSearchEntry[];
  theme: AppTheme;
  activeProfileName?: string;
  onChangeTheme: (theme: AppTheme) => void;
  onClose: () => void;
  onNavigateView: (
    view:
      | 'dashboard'
      | 'quiz'
      | 'review'
      | 'exams'
      | 'search'
      | 'catalog'
      | 'print'
      | 'curate'
      | 'backup'
      | 'profile'
  ) => void;
  onLogout?: () => void;
  onStartFilteredQuiz: (
    categories: QuestionCategory[],
    difficulty: DifficultyLevel | 'ALL'
  ) => void;
  onPracticeQuestion: (question: KnowledgeQuestion) => void;
  onEditQuestion: (question: KnowledgeQuestion) => void;
  onOpenSearchAndEdit: (initialQuery?: string) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  questions,
  sharedSearchIndex,
  theme,
  activeProfileName,
  onChangeTheme,
  onClose,
  onNavigateView,
  onLogout,
  onStartFilteredQuiz,
  onPracticeQuestion,
  onEditQuestion,
  onOpenSearchAndEdit,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const deferredQuery = useDeferredValue(query);
  const trimmedRaw = deferredQuery.trim();
  const trimmed = trimmedRaw.toLowerCase();

  const matchingCategories = useMemo(() => {
    const all = Object.values(QuestionCategory);
    if (!trimmed) return all.slice(0, 4);
    return all.filter((c) => c.toLowerCase().includes(trimmed));
  }, [trimmed]);

  const localIndex = useMemo(
    () => (sharedSearchIndex ? [] : buildQuestionSearchIndex(questions)),
    [questions, sharedSearchIndex]
  );
  const searchIndex = sharedSearchIndex ?? localIndex;

  const matchingItems = useMemo(() => {
    if (!trimmedRaw) {
      return questions.slice(0, 5).map((q) => ({
        question: q,
        score: 0,
        matchedFields: [],
        codeNumber: 0,
      }));
    }
    return searchQuestionsInIndex(searchIndex, trimmedRaw, {
      scope: 'all',
      sort: 'relevance',
      limit: 8,
    });
  }, [questions, searchIndex, trimmedRaw]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && matchingItems.length > 0 && trimmed) {
      e.preventDefault();
      if (e.shiftKey) {
        onEditQuestion(matchingItems[0].question);
      } else {
        onPracticeQuestion(matchingItems[0].question);
      }
      onClose();
    }
  };

  const renderThemeIcon = (id: AppTheme) => {
    if (id === 'dark') return <Moon className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />;
    if (id === 'paper') return <BookOpen className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />;
    return <Sun className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--surface-overlay)] backdrop-blur-[2px] p-3 pt-6 sm:p-4 sm:pt-16 md:pt-24 pt-safe"
      role="dialog"
      aria-modal="true"
      aria-label="جستجو و دسترسی سریع"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{opacity: 0, y: -8}}
        animate={{opacity: 1, y: 0}}
        transition={{duration: 0.14}}
        className="w-full max-w-xl max-h-[82dvh] flex flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--popover-shadow)]"
      >
        <div className="shrink-0 flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-3.5 sm:px-4 py-2.5 sm:py-3">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="جستجو با کد، متن سوال، منبع یا تم..."
            className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto divide-y divide-[var(--border-hairline)] p-2">
          {/* Quick Navigation */}
          <div className="py-2 px-2">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                بخش‌های اصلی برنامه
              </p>
              {onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--danger-ink)] hover:underline cursor-pointer"
                >
                  <LogOut className="w-3 h-3" aria-hidden="true" />
                  <span>تغییر کاربر / خروج{activeProfileName ? ` (${activeProfileName})` : ''}</span>
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onNavigateView('dashboard');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Home className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>پیشخوان امروز</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('quiz');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>آزمون تصادفی</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('review');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>مرور و نشانک‌ها</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('exams');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Clock className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>آزمون‌های زمان‌دار</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenSearchAndEdit(query.trim() || undefined);
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>جستجو و ویرایش</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('catalog');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>دسته‌بندی‌ها</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('curate');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>ارتقای بانک</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('backup');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Network className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>شبکه و پشتیبان</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('print');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>برگه چاپی</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('profile');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <User className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <span>پروفایل و سابقه</span>
              </button>
            </div>
          </div>

          {/* Quick Theme Switcher */}
          <div className="py-2 px-2">
            <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">
              تغییر سریع تم ظاهری
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeTheme(opt.id)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    theme === opt.id
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {renderThemeIcon(opt.id)}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Quick Category Launch */}
          {matchingCategories.length > 0 && (
            <div className="py-2 px-2">
              <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">
                شروع سریع آزمون موضوعی
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {matchingCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      onStartFilteredQuiz([cat], 'ALL');
                      onClose();
                    }}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer text-right"
                  >
                    <span className="font-medium">{cat}</span>
                    <ArrowLeft className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Direct Questions */}
          <div className="py-2 px-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                پرسش‌های بانک دانش ({formatPersianNumber(matchingItems.length)} مورد)
              </p>
              {trimmedRaw && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenSearchAndEdit(trimmedRaw);
                    onClose();
                  }}
                  className="text-[11px] font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
                >
                  مشاهده همه در جستجو و ویرایش
                </button>
              )}
            </div>
            {matchingItems.length === 0 ? (
              <p className="px-2 py-3 text-xs text-[var(--text-muted)]">
                سوالی مطابق جستجو یافت نشد.
              </p>
            ) : (
              <div className="space-y-1">
                {matchingItems.map((item) => {
                  const q = item.question;
                  return (
                    <div
                      key={q.id}
                      data-difficulty-level={getDifficultyMeta(q.difficulty).level}
                      className="diff-row-accent w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-right hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onPracticeQuestion(q);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-right cursor-pointer"
                      >
                        <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {q.questionText}
                        </p>
                        <div className="text-[11px] text-[var(--text-muted)] mt-1 flex flex-wrap items-center gap-2">
                          {q.code && (
                            <QuestionCodeBadge code={q.code} compact={true} interactive={false} />
                          )}
                          <span>{q.category}</span>
                          <DifficultyBadge
                            difficulty={q.difficulty}
                            showPoints={true}
                            showTierTitle={false}
                            compact={true}
                          />
                          <span>{formatPersianNumber(q.shownCount)} نمایش</span>
                          {item.matchedFields.length > 0 && (
                            <span className="text-[var(--text-secondary)]">
                              · {item.matchedFields.map((f) => SEARCH_FIELD_LABELS[f]).join('، ')}
                            </span>
                          )}
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onEditQuestion(q);
                            onClose();
                          }}
                          title="ویرایش سریع سوال"
                          aria-label={`ویرایش سوال ${q.code || ''}`}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                          <span>ویرایش</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onPracticeQuestion(q);
                            onClose();
                          }}
                          title="شروع آزمون تکی"
                          aria-label={`آزمون تکی سوال ${q.code || ''}`}
                          className="p-1.5 rounded-md text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="mt-2 pt-2 border-t border-[var(--border-hairline)] text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-3">
              <span>Enter: شروع آزمون اولین نتیجه</span>
              <span aria-hidden="true">·</span>
              <span>Shift+Enter: ویرایش اولین نتیجه</span>
              <span aria-hidden="true">·</span>
              <span>Esc: بستن</span>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
