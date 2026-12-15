import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, FolderOpen, Globe, Network, Play, Search, X} from 'lucide-react';
import {motion} from 'motion/react';
import {DifficultyLevel, KnowledgeQuestion, QuestionCategory} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';

interface CommandPaletteModalProps {
  questions: KnowledgeQuestion[];
  onClose: () => void;
  onNavigateView: (view: 'quiz' | 'catalog' | 'curate' | 'backup') => void;
  onStartFilteredQuiz: (
    category: QuestionCategory | 'ALL',
    difficulty: DifficultyLevel | 'ALL'
  ) => void;
  onPracticeQuestion: (question: KnowledgeQuestion) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  questions,
  onClose,
  onNavigateView,
  onStartFilteredQuiz,
  onPracticeQuestion,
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

  const trimmed = query.trim().toLowerCase();

  const matchingCategories = useMemo(() => {
    const all = Object.values(QuestionCategory);
    if (!trimmed) return all.slice(0, 4);
    return all.filter((c) => c.toLowerCase().includes(trimmed));
  }, [trimmed]);

  const matchingQuestions = useMemo(() => {
    if (!trimmed) return questions.slice(0, 5);
    return questions
      .filter((q) => {
        const hay = `${q.questionText} ${q.category} ${q.sourceName} ${q.options.join(' ')}`.toLowerCase();
        return hay.includes(trimmed);
      })
      .slice(0, 8);
  }, [questions, trimmed]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 p-4 pt-16 md:pt-24"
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
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[#E5E0D5] bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[#E5E0D5] px-4 py-3">
          <Search className="w-4 h-4 text-[#78716C] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو در سوالات، منابع، موضوعات یا بخش‌های برنامه..."
            className="flex-1 bg-transparent text-sm text-[#1C1917] placeholder:text-[#78716C] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto divide-y divide-[#F3EFE7] p-2">
          {/* Quick Navigation */}
          <div className="py-2 px-2">
            <p className="text-[11px] font-semibold text-[#78716C] mb-1.5">بخش‌های اصلی برنامه</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onNavigateView('quiz');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span>آزمون تصادفی</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('catalog');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span>دسته‌بندی‌ها</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('curate');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span>ارتقای بانک</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavigateView('backup');
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
              >
                <Network className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span>شبکه و پشتیبان</span>
              </button>
            </div>
          </div>

          {/* Quick Category Launch */}
          {matchingCategories.length > 0 && (
            <div className="py-2 px-2">
              <p className="text-[11px] font-semibold text-[#78716C] mb-1.5">
                شروع سریع آزمون موضوعی
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {matchingCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      onStartFilteredQuiz(cat, 'ALL');
                      onClose();
                    }}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer text-right"
                  >
                    <span className="font-medium">{cat}</span>
                    <ArrowLeft className="w-3.5 h-3.5 text-[#78716C]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Direct Questions */}
          <div className="py-2 px-2">
            <p className="text-[11px] font-semibold text-[#78716C] mb-1.5">
              پرسش‌های بانک دانش ({formatPersianNumber(matchingQuestions.length)} مورد)
            </p>
            {matchingQuestions.length === 0 ? (
              <p className="px-2 py-3 text-xs text-[#78716C]">سوالی مطابق جستجو یافت نشد.</p>
            ) : (
              <div className="space-y-1">
                {matchingQuestions.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      onPracticeQuestion(q);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-right hover:bg-[#FBF9F5] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#1C1917] truncate">
                        {q.questionText}
                      </p>
                      <p className="text-[11px] text-[#78716C] mt-0.5">
                        {q.category} · سطح {q.difficulty} · {formatPersianNumber(q.shownCount)} نمایش
                      </p>
                    </div>
                    <Play className="w-3.5 h-3.5 text-[#1E3A8A] shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
