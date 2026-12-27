import React, {useEffect, useState} from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  FolderPlus,
  Lightbulb,
  Loader2,
  NotebookPen,
  X,
} from 'lucide-react';
import {
  BookmarkRecord,
  KnowledgeQuestion,
  QuestionNoteRecord,
  StudyCollectionRecord,
  StudyGuideCache,
} from '../types/knowledge';
import {fetchQuestionDeepBreakdown, fetchQuestionHint} from '../utils/studyGuideClient';

const OPTION_LETTERS = ['الف', 'ب', 'ج', 'د'];

interface QuestionStudyToolsProps {
  question: KnowledgeQuestion;
  bookmark: BookmarkRecord | null;
  note: QuestionNoteRecord | null;
  collections: StudyCollectionRecord[];
  isAnswered: boolean;
  onToggleBookmark: (questionId: string) => Promise<void>;
  onSetBookmarkCollections: (questionId: string, collectionIds: string[]) => Promise<void>;
  onCreateCollection: (name: string) => Promise<StudyCollectionRecord>;
  onSaveNote: (questionId: string, content: string) => Promise<void>;
  onSaveStudyGuide: (
    questionId: string,
    partial: Partial<Omit<StudyGuideCache, 'updatedAt'>>
  ) => Promise<void>;
}

export const QuestionStudyTools: React.FC<QuestionStudyToolsProps> = ({
  question,
  bookmark,
  note,
  collections,
  isAnswered,
  onToggleBookmark,
  onSetBookmarkCollections,
  onCreateCollection,
  onSaveNote,
  onSaveStudyGuide,
}) => {
  const [showCollections, setShowCollections] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [collectionBusy, setCollectionBusy] = useState(false);

  const [showNoteEditor, setShowNoteEditor] = useState(false);
  const [noteDraft, setNoteDraft] = useState(note?.content ?? '');
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSavedToast, setNoteSavedToast] = useState(false);

  const [hintOpen, setHintOpen] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);

  const [deepOpen, setDeepOpen] = useState(false);
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepError, setDeepError] = useState<string | null>(null);

  useEffect(() => {
    setNoteDraft(note?.content ?? '');
    setHintOpen(false);
    setHintError(null);
    setDeepOpen(false);
    setDeepError(null);
    setShowCollections(false);
    setShowNoteEditor(false);
    setNoteSavedToast(false);
  }, [question.id, note?.content]);

  const isBookmarked = Boolean(bookmark && !bookmark.deletedAt);
  const hasNote = Boolean(note && note.content.trim().length > 0);
  const cachedHint = question.studyGuide?.hint;
  const cachedBreakdown = question.studyGuide?.optionReasons;
  const cachedDeepNote = question.studyGuide?.deepNote;
  const cachedMemoryTip = question.studyGuide?.memoryTip;

  const handleRequestHint = async () => {
    if (hintOpen) {
      setHintOpen(false);
      return;
    }
    setHintOpen(true);
    setHintError(null);
    if (cachedHint) return;
    setHintLoading(true);
    try {
      const hint = await fetchQuestionHint(question);
      await onSaveStudyGuide(question.id, {hint});
    } catch (err) {
      setHintError(err instanceof Error ? err.message : 'خطا در دریافت تلمیح.');
    } finally {
      setHintLoading(false);
    }
  };

  const handleRequestDeepBreakdown = async () => {
    if (deepOpen) {
      setDeepOpen(false);
      return;
    }
    setDeepOpen(true);
    setDeepError(null);
    if (cachedBreakdown && cachedBreakdown.length > 0) return;
    setDeepLoading(true);
    try {
      const res = await fetchQuestionDeepBreakdown(question);
      await onSaveStudyGuide(question.id, res);
    } catch (err) {
      setDeepError(err instanceof Error ? err.message : 'خطا در دریافت تحلیل عمیق گزینه‌ها.');
    } finally {
      setDeepLoading(false);
    }
  };

  const handleSaveNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNoteSaving(true);
    try {
      await onSaveNote(question.id, noteDraft);
      setNoteSavedToast(true);
      window.setTimeout(() => setNoteSavedToast(false), 1800);
    } finally {
      setNoteSaving(false);
    }
  };

  const handleToggleCollection = async (collectionId: string) => {
    const currentIds = bookmark?.collectionIds ?? [];
    const nextIds = currentIds.includes(collectionId)
      ? currentIds.filter((id) => id !== collectionId)
      : [...currentIds, collectionId];
    await onSetBookmarkCollections(question.id, nextIds);
  };

  const handleQuickCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCollectionName.trim();
    if (clean.length < 2) return;
    setCollectionBusy(true);
    try {
      const created = await onCreateCollection(clean);
      const nextIds = Array.from(new Set([...(bookmark?.collectionIds ?? []), created.id]));
      await onSetBookmarkCollections(question.id, nextIds);
      setNewCollectionName('');
    } finally {
      setCollectionBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact single-line action strip */}
      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => void onToggleBookmark(question.id)}
          aria-pressed={isBookmarked}
          className={`min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            isBookmarked
              ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>{isBookmarked ? 'نشان‌گذاری‌شده' : 'نشان‌گذاری'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowCollections((prev) => !prev);
            setShowNoteEditor(false);
          }}
          className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 sm:py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer whitespace-nowrap"
        >
          <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            مجموعه
            {bookmark && bookmark.collectionIds.length > 0
              ? ` (${new Intl.NumberFormat('fa-IR').format(bookmark.collectionIds.length)})`
              : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowNoteEditor((prev) => !prev);
            setShowCollections(false);
          }}
          className={`min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            hasNote
              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{hasNote ? 'یادداشت دارد' : 'یادداشت شخصی'}</span>
        </button>

        {!isAnswered ? (
          <button
            type="button"
            onClick={() => void handleRequestHint()}
            className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 sm:py-1.5 text-xs font-medium text-[var(--warning-text)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <Lightbulb className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{hintOpen ? 'بستن تلمیح' : 'تلمیح قبل از پاسخ'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleRequestDeepBreakdown()}
            className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-ink)]/40 bg-[var(--accent-soft)] px-3 py-2 sm:py-1.5 text-xs font-medium text-[var(--accent-ink)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{deepOpen ? 'بستن تحلیل عمیق' : 'تحلیل عمیق گزینه‌ها'}</span>
          </button>
        )}
      </div>

      {/* Collection Picker */}
      {showCollections && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              افزودن به مجموعه‌های مطالعه
            </span>
            <button
              type="button"
              onClick={() => setShowCollections(false)}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="بستن"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {collections.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {collections.map((col) => {
                const selected = Boolean(bookmark?.collectionIds.includes(col.id));
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => void handleToggleCollection(col.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'border-[var(--accent-ink)] bg-[var(--bg-surface)] text-[var(--accent-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{backgroundColor: col.color}}
                      aria-hidden="true"
                    />
                    <span>{col.name}</span>
                    {selected && <Check className="w-3 h-3" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              هنوز مجموعه‌ای نساخته‌اید؛ همین‌جا اولین مجموعه خود را بسازید.
            </p>
          )}

          <form onSubmit={handleQuickCreateCollection} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              placeholder="نام مجموعه جدید (مثلاً مرور شب امتحان)"
              maxLength={60}
              className="flex-1 min-h-[40px] sm:min-h-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 sm:py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={collectionBusy || newCollectionName.trim().length < 2}
              className="min-h-[40px] sm:min-h-0 rounded-lg bg-[var(--accent)] px-3.5 py-2 sm:py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              ایجاد و افزودن
            </button>
          </form>
        </div>
      )}

      {/* Personal Note Editor */}
      {showNoteEditor && (
        <form
          onSubmit={handleSaveNoteSubmit}
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`note-${question.id}`}
              className="text-xs font-semibold text-[var(--text-primary)]"
            >
              یادداشت شخصی شما برای این سوال
            </label>
            <button
              type="button"
              onClick={() => setShowNoteEditor(false)}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="بستن یادداشت"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            id={`note-${question.id}`}
            rows={3}
            maxLength={2000}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="نکته کلیدی، رمز حافظه یا منبع دلخواه خود را بنویسید..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs leading-6 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-y"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {noteSavedToast
                ? 'یادداشت ذخیره شد.'
                : `${new Intl.NumberFormat('fa-IR').format(noteDraft.length)} / ۲۰۰۰ نویسه`}
            </span>
            <div className="flex items-center gap-2">
              {hasNote && (
                <button
                  type="button"
                  disabled={noteSaving}
                  onClick={() => {
                    setNoteDraft('');
                    void onSaveNote(question.id, '');
                  }}
                  className="text-xs text-[var(--danger-ink)] hover:underline cursor-pointer"
                >
                  پاک کردن
                </button>
              )}
              <button
                type="submit"
                disabled={noteSaving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                {noteSaving && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                <span>ذخیره یادداشت</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Pre-answer Hint Panel */}
      {hintOpen && !isAnswered && (
        <div className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-3 text-xs leading-6 text-[var(--warning-text)]">
          {hintLoading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>در حال تهیه تلمیح آموزشی بدون لو دادن پاسخ...</span>
            </span>
          ) : hintError ? (
            <span>{hintError}</span>
          ) : (
            <p>
              <strong className="font-semibold">تلمیح: </strong>
              {cachedHint}
            </p>
          )}
        </div>
      )}

      {/* Post-answer Deep Breakdown Panel */}
      {deepOpen && isAnswered && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3 text-xs leading-6">
          {deepLoading ? (
            <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
              <span>در حال تحلیل دقیق تمام گزینه‌ها...</span>
            </span>
          ) : deepError ? (
            <p className="text-[var(--danger-ink)]">{deepError}</p>
          ) : (
            <>
              {cachedDeepNote && (
                <p className="text-[var(--text-primary)]">
                  <strong className="font-semibold">نکته تحلیلی: </strong>
                  {cachedDeepNote}
                </p>
              )}
              {cachedMemoryTip && (
                <p className="text-[var(--accent-ink)]">
                  <strong className="font-semibold">رمز به خاطر سپردن: </strong>
                  {cachedMemoryTip}
                </p>
              )}
              {cachedBreakdown && cachedBreakdown.length > 0 && (
                <ul className="space-y-1.5 pt-2 border-t border-[var(--border-hairline)]">
                  {cachedBreakdown.map((item) => {
                    const isRight = item.index === question.correctIndex;
                    return (
                      <li key={item.index} className="flex items-start gap-2 text-[var(--text-secondary)]">
                        <span
                          className={`font-semibold shrink-0 ${
                            isRight ? 'text-[var(--success-ink)]' : 'text-[var(--danger-ink)]'
                          }`}
                        >
                          گزینه {OPTION_LETTERS[item.index] ?? item.index + 1}:
                        </span>
                        <span>{item.reason}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
