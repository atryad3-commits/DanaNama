import React, {useState} from 'react';
import {Save, X} from 'lucide-react';
import {
  DifficultyLevel,
  KnowledgeQuestion,
  QuestionCategory,
} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';

interface QuestionEditorModalProps {
  question: KnowledgeQuestion;
  onClose: () => void;
  onSave: (updated: KnowledgeQuestion, recalculatePastAnswers: boolean) => Promise<void>;
}

export const QuestionEditorModal: React.FC<QuestionEditorModalProps> = ({
  question,
  onClose,
  onSave,
}) => {
  const [questionText, setQuestionText] = useState(question.questionText);
  const [options, setOptions] = useState<[string, string, string, string]>([
    question.options[0],
    question.options[1],
    question.options[2],
    question.options[3],
  ]);
  const [correctIndex, setCorrectIndex] = useState<number>(question.correctIndex);
  const [category, setCategory] = useState<QuestionCategory>(question.category);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(question.difficulty);
  const [explanation, setExplanation] = useState(question.explanation);
  const [sourceName, setSourceName] = useState(question.sourceName);
  const [sourceUrl, setSourceUrl] = useState(question.sourceUrl ?? '');
  const [recalculatePast, setRecalculatePast] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (questionText.trim().length < 5 || options.some((o) => o.trim().length === 0)) {
      setError('متن سوال و هر چهار گزینه باید تکمیل شوند.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave(
        {
          ...question,
          questionText: questionText.trim(),
          options: [
            options[0].trim(),
            options[1].trim(),
            options[2].trim(),
            options[3].trim(),
          ],
          correctIndex,
          category,
          difficulty,
          explanation: explanation.trim() || 'توضیح اصلاح‌شده توسط کاربر.',
          sourceName: sourceName.trim() || 'اصلاح‌شده توسط کاربر',
          sourceUrl: sourceUrl.trim() || undefined,
        },
        recalculatePast
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تغییرات سوال.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-question-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#E5E0D5] bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#E5E0D5]">
          <h3 id="edit-question-title" className="font-serif text-lg font-bold text-[#1C1917]">
            تصحیح سوال، گزینه‌ها و پاسخ صحیح
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
            aria-label="بستن فرم ویرایش"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#44403C] mb-1">دسته‌بندی موضوعی</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as QuestionCategory)}
                className="w-full h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm"
              >
                {Object.values(QuestionCategory).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#44403C] mb-1">سطح سختی</label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                className="w-full h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm"
              >
                {Object.values(DifficultyLevel).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#44403C] mb-1">متن سوال</label>
            <textarea
              rows={2}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] p-3 text-sm leading-relaxed"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[#44403C]">
              گزینه‌ها (گزینه صحیح را انتخاب نمایید)
            </p>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <input
                  type="radio"
                  name="edit-correct-index"
                  checked={correctIndex === idx}
                  onChange={() => setCorrectIndex(idx)}
                  aria-label={`انتخاب گزینه ${idx + 1} به‌عنوان پاسخ صحیح`}
                  className="h-4 w-4 accent-[#15803D] cursor-pointer"
                />
                <input
                  type="text"
                  value={opt}
                  onChange={(e) => {
                    const next = [...options] as [string, string, string, string];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  placeholder={`گزینه ${formatPersianNumber(idx + 1)}`}
                  className="flex-1 h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#44403C] mb-1">توضیح پاسخ</label>
            <textarea
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] p-3 text-sm leading-relaxed"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#44403C] mb-1">نام منبع</label>
              <input
                type="text"
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                className="w-full h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#44403C] mb-1">آدرس منبع</label>
              <input
                type="url"
                dir="ltr"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                className="w-full h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm text-left"
              />
            </div>
          </div>

          {question.answerHistory.length > 0 && (
            <label className="flex items-center gap-2.5 text-xs text-[#44403C] pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={recalculatePast}
                onChange={(e) => setRecalculatePast(e.target.checked)}
                className="h-4 w-4 accent-[#1E3A8A]"
              />
              <span>
                بازمحاسبه وضعیت درست/نادرست پاسخ‌های قبلی این سوال بر اساس پاسخ صحیح اصلاح‌شده
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          <div className="pt-4 border-t border-[#E5E0D5] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#44403C] bg-[#F3EFE7] rounded-lg hover:bg-[#E5E0D5] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1E3A8A] rounded-lg hover:bg-[#172E6E] disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isSaving ? 'در حال ذخیره...' : 'ذخیره اصلاحات'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
