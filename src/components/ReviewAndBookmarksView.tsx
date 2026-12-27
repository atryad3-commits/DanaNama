import React, {useEffect, useMemo, useState} from 'react';
import {
  Bookmark,
  CheckCircle2,
  FolderPlus,
  Layers,
  NotebookPen,
  Play,
  Printer,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BookmarkRecord,
  KnowledgeQuestion,
  LeitnerBox,
  QuestionNoteRecord,
  ReviewQuality,
  ReviewStateRecord,
  StudyCollectionRecord,
} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';
import {nextOptionPermutation} from '../utils/random';
import {
  isReviewDue,
  LEITNER_BOX_LABELS,
  previewNextIntervalLabel,
  summarizeReviewStates,
} from '../utils/spacedRepetition';
import {DifficultyBadge} from './DifficultyBadge';
import {PageHeader} from './PageHeader';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {MathRichText, QuestionVisuals} from './QuestionVisuals';

type ReviewTab = 'queue' | 'flashcard' | 'bookmarks' | 'notes';

const COLLECTION_COLORS = [
  '#0B63A6',
  '#0F766E',
  '#15803D',
  '#B45309',
  '#B91C1C',
  '#4338CA',
];

const RATING_BUTTONS: Array<{
  quality: ReviewQuality;
  label: string;
  keyHint: string;
  tone: string;
}> = [
  {
    quality: 1,
    label: 'دوباره',
    keyHint: '۱',
    tone: 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)] hover:opacity-90',
  },
  {
    quality: 2,
    label: 'سخت',
    keyHint: '۲',
    tone: 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)] hover:opacity-90',
  },
  {
    quality: 3,
    label: 'خوب',
    keyHint: '۳',
    tone: 'border-[var(--accent-ink)]/40 bg-[var(--accent-soft)] text-[var(--accent-ink)] hover:opacity-90',
  },
  {
    quality: 4,
    label: 'آسان',
    keyHint: '۴',
    tone: 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)] hover:opacity-90',
  },
];

interface ReviewAndBookmarksViewProps {
  questions: KnowledgeQuestion[];
  reviewStates: ReviewStateRecord[];
  studyCollections: StudyCollectionRecord[];
  bookmarks: BookmarkRecord[];
  questionNotes: QuestionNoteRecord[];
  initialTab?: ReviewTab;
  onRateReview: (questionId: string, quality: ReviewQuality) => Promise<void>;
  onToggleBookmark: (questionId: string) => Promise<void>;
  onCreateCollection: (
    name: string,
    description?: string,
    color?: string
  ) => Promise<StudyCollectionRecord>;
  onDeleteCollection: (collectionId: string) => Promise<void>;
  onSaveNote: (questionId: string, content: string) => Promise<void>;
  onPracticeQuestion: (question: KnowledgeQuestion) => void;
  onStartCollectionQuiz: (questionIds: string[], title: string) => void;
  onPrintCollection: (questionIds: string[], title: string) => void;
}

export const ReviewAndBookmarksView: React.FC<ReviewAndBookmarksViewProps> = ({
  questions,
  reviewStates,
  studyCollections,
  bookmarks,
  questionNotes,
  initialTab = 'queue',
  onRateReview,
  onToggleBookmark,
  onCreateCollection,
  onDeleteCollection,
  onSaveNote,
  onPracticeQuestion,
  onStartCollectionQuiz,
  onPrintCollection,
}) => {
  const [activeTab, setActiveTab] = useState<ReviewTab>(initialTab);
  const [selectedBox, setSelectedBox] = useState<LeitnerBox | 'DUE' | 'ALL'>('DUE');
  const [reviewIndex, setReviewIndex] = useState(0);
  const [selectedOptionIdx, setSelectedOptionIdx] = useState<number | null>(null);
  const [reviewDisplayNonce, setReviewDisplayNonce] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isRating, setIsRating] = useState(false);

  const [selectedCollectionId, setSelectedCollectionId] = useState<string | 'ALL' | 'UNGROUPED'>('ALL');
  const [newColName, setNewColName] = useState('');
  const [newColDesc, setNewColDesc] = useState('');
  const [newColColor, setNewColColor] = useState(COLLECTION_COLORS[0]);
  const [colCreating, setColCreating] = useState(false);

  const [editingNoteQId, setEditingNoteQId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteFilter, setNoteFilter] = useState('');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const questionMap = useMemo(() => {
    const map = new Map<string, KnowledgeQuestion>();
    for (const q of questions) {
      if (!q.deletedAt) map.set(q.id, q);
    }
    return map;
  }, [questions]);

  const activeCollections = useMemo(
    () => studyCollections.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name, 'fa')),
    [studyCollections]
  );

  const activeBookmarks = useMemo(
    () =>
      bookmarks
        .filter((b) => !b.deletedAt && questionMap.has(b.questionId))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [bookmarks, questionMap]
  );

  const activeNotes = useMemo(
    () =>
      questionNotes
        .filter((n) => !n.deletedAt && n.content.trim().length > 0 && questionMap.has(n.questionId))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [questionNotes, questionMap]
  );

  const activeQuestionIds = useMemo(() => new Set(questionMap.keys()), [questionMap]);
  const reviewSummary = useMemo(
    () => summarizeReviewStates(reviewStates, activeQuestionIds),
    [reviewStates, activeQuestionIds]
  );

  const reviewStateMap = useMemo(() => {
    const map = new Map<string, ReviewStateRecord>();
    for (const r of reviewStates) {
      if (!r.deletedAt) map.set(r.questionId, r);
    }
    return map;
  }, [reviewStates]);

  const queueItems = useMemo(() => {
    const list: Array<{question: KnowledgeQuestion; state: ReviewStateRecord | null}> = [];
    if (selectedBox === 'DUE') {
      const now = Date.now();
      for (const r of reviewStates) {
        if (r.deletedAt || !isReviewDue(r, now)) continue;
        const q = questionMap.get(r.questionId);
        if (q) list.push({question: q, state: r});
      }
      list.sort((a, b) =>
        (a.state?.nextReviewAt ?? '').localeCompare(b.state?.nextReviewAt ?? '')
      );
      return list;
    }

    if (selectedBox === 'ALL') {
      for (const r of reviewStates) {
        if (r.deletedAt) continue;
        const q = questionMap.get(r.questionId);
        if (q) list.push({question: q, state: r});
      }
      list.sort((a, b) =>
        (a.state?.nextReviewAt ?? '').localeCompare(b.state?.nextReviewAt ?? '')
      );
      return list;
    }

    for (const r of reviewStates) {
      if (r.deletedAt || r.box !== selectedBox) continue;
      const q = questionMap.get(r.questionId);
      if (q) list.push({question: q, state: r});
    }
    list.sort((a, b) =>
      (a.state?.nextReviewAt ?? '').localeCompare(b.state?.nextReviewAt ?? '')
    );
    return list;
  }, [reviewStates, questionMap, selectedBox]);

  const safeIndex = queueItems.length > 0 ? Math.min(reviewIndex, queueItems.length - 1) : 0;
  const currentReviewItem = queueItems[safeIndex] ?? null;

  const optionPermutation = useMemo(() => {
    void reviewDisplayNonce;
    void activeTab;
    if (!currentReviewItem) return [0, 1, 2, 3] as [number, number, number, number];
    return nextOptionPermutation(
      currentReviewItem.question.id,
      currentReviewItem.question.correctIndex
    );
  }, [
    currentReviewItem?.question.id,
    currentReviewItem?.question.correctIndex,
    reviewDisplayNonce,
    activeTab,
  ]);

  useEffect(() => {
    setSelectedOptionIdx(null);
    setIsFlipped(false);
  }, [currentReviewItem?.question.id, activeTab]);

  const handleRate = async (quality: ReviewQuality) => {
    if (!currentReviewItem || isRating) return;
    setIsRating(true);
    try {
      await onRateReview(currentReviewItem.question.id, quality);
      setSelectedOptionIdx(null);
      setIsFlipped(false);
      setReviewDisplayNonce((prev) => prev + 1);
      setReviewIndex((prev) => (prev + 1 >= queueItems.length ? 0 : prev));
    } finally {
      setIsRating(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'flashcard' && activeTab !== 'queue') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (!currentReviewItem) return;
      if (activeTab === 'flashcard' && e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
        return;
      }
      const canRate =
        (activeTab === 'flashcard' && isFlipped) ||
        (activeTab === 'queue' && selectedOptionIdx !== null);
      if (canRate && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        void handleRate(Number(e.key) as ReviewQuality);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const filteredBookmarks = useMemo(() => {
    if (selectedCollectionId === 'ALL') return activeBookmarks;
    if (selectedCollectionId === 'UNGROUPED') {
      return activeBookmarks.filter((b) => b.collectionIds.length === 0);
    }
    return activeBookmarks.filter((b) => b.collectionIds.includes(selectedCollectionId));
  }, [activeBookmarks, selectedCollectionId]);

  const filteredNotes = useMemo(() => {
    const q = noteFilter.trim().toLowerCase();
    if (!q) return activeNotes;
    return activeNotes.filter((n) => {
      const question = questionMap.get(n.questionId);
      return (
        n.content.toLowerCase().includes(q) ||
        Boolean(question?.questionText.toLowerCase().includes(q)) ||
        Boolean(question?.code?.toLowerCase().includes(q))
      );
    });
  }, [activeNotes, noteFilter, questionMap]);

  const handleCreateCollectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newColName.trim();
    if (clean.length < 2 || colCreating) return;
    setColCreating(true);
    try {
      const created = await onCreateCollection(clean, newColDesc.trim(), newColColor);
      setNewColName('');
      setNewColDesc('');
      setSelectedCollectionId(created.id);
    } finally {
      setColCreating(false);
    }
  };

  const selectedCollectionObj = activeCollections.find((c) => c.id === selectedCollectionId) ?? null;

  const currentBookmarkQuestionIds = filteredBookmarks.map((b) => b.questionId);
  const currentCollectionTitle = selectedCollectionObj
    ? selectedCollectionObj.name
    : selectedCollectionId === 'UNGROUPED'
      ? 'نشانک‌های دسته‌بندی‌نشده'
      : 'همه نشانک‌ها';

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
      <PageHeader
        title="مرور هوشمند و نشانک‌ها"
        description="مرور زمان‌بندی‌شده به روش لایتنر و SM-2، فلش‌کارت، مجموعه‌های مطالعه و دفترچه یادداشت شخصی."
        actions={
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] tabular-nums">
            <span>
              آماده مرور:{' '}
              <strong className="font-bold text-[var(--accent-ink)]">
                {formatPersianNumber(reviewSummary.dueCount)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              نشانک:{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {formatPersianNumber(activeBookmarks.length)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              یادداشت:{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {formatPersianNumber(activeNotes.length)}
              </strong>
            </span>
          </div>
        }
      />

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="بخش‌های مرور و نشانک"
        className="flex items-center gap-1 p-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] w-full sm:w-fit overflow-x-auto no-scrollbar"
      >
        {(
          [
            {id: 'queue', label: 'مرور روزانه', count: reviewSummary.dueCount, icon: RotateCcw},
            {id: 'flashcard', label: 'فلش‌کارت', count: queueItems.length, icon: Layers},
            {id: 'bookmarks', label: 'نشانک‌ها و مجموعه‌ها', count: activeBookmarks.length, icon: Bookmark},
            {id: 'notes', label: 'یادداشت‌های من', count: activeNotes.length, icon: NotebookPen},
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
              <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                ({formatPersianNumber(tab.count)})
              </span>
            </button>
          );
        })}
      </div>

      {/* Leitner Box Summary Strip for queue & flashcard */}
      {(activeTab === 'queue' || activeTab === 'flashcard') && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedBox('DUE');
                setReviewIndex(0);
              }}
              className={`rounded-xl border px-3 py-3 text-right transition-colors cursor-pointer ${
                selectedBox === 'DUE'
                  ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <p className="text-[11px] text-[var(--text-muted)]">سررسید امروز</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[var(--accent-ink)]">
                {formatPersianNumber(reviewSummary.dueCount)}
              </p>
            </button>
            {([1, 2, 3, 4, 5] as LeitnerBox[]).map((box) => (
              <button
                key={box}
                type="button"
                onClick={() => {
                  setSelectedBox(box);
                  setReviewIndex(0);
                }}
                className={`rounded-xl border px-3 py-3 text-right transition-colors cursor-pointer ${
                  selectedBox === box
                    ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <p className="text-[11px] text-[var(--text-muted)]">
                  {LEITNER_BOX_LABELS[box].title}
                </p>
                <p className="mt-1 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                  {formatPersianNumber(reviewSummary.boxCounts[box])}
                </p>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSelectedBox('ALL');
                setReviewIndex(0);
              }}
              className={`rounded-xl border px-3 py-3 text-right transition-colors cursor-pointer ${
                selectedBox === 'ALL'
                  ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <p className="text-[11px] text-[var(--text-muted)]">همه کارت‌ها</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {formatPersianNumber(reviewSummary.totalTracked)}
              </p>
            </button>
          </div>

          {!currentReviewItem ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center space-y-2 shadow-[var(--card-shadow)]">
              <CheckCircle2 className="w-8 h-8 text-[var(--success-ink)] mx-auto" aria-hidden="true" />
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
                {selectedBox === 'DUE'
                  ? 'آفرین! فعلاً کارت سررسیدشده‌ای برای مرور ندارید.'
                  : 'در این جعبه هنوز سوالی ثبت نشده است.'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                با پاسخ دادن به سوالات در بخش «آزمون تصادفی»، کارت‌های جدید به‌صورت خودکار وارد جعبه لایتنر می‌شوند.
              </p>
            </div>
          ) : activeTab === 'queue' ? (
            <article className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 lg:p-8 shadow-[var(--card-shadow)] space-y-5 sm:space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)] border-b border-[var(--border-hairline)] pb-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {currentReviewItem.question.code && (
                    <QuestionCodeBadge code={currentReviewItem.question.code} compact={true} />
                  )}
                  <span className="font-semibold text-[var(--accent-ink)]">
                    {currentReviewItem.question.category}
                  </span>
                  <DifficultyBadge difficulty={currentReviewItem.question.difficulty} compact={true} />
                  {currentReviewItem.state && (
                    <span className="text-[var(--text-muted)]">
                      · {LEITNER_BOX_LABELS[currentReviewItem.state.box].title}
                    </span>
                  )}
                </div>
                <span className="tabular-nums text-[var(--text-muted)]">
                  کارت {formatPersianNumber(safeIndex + 1)} از {formatPersianNumber(queueItems.length)}
                </span>
              </div>

              <h2 className="font-serif text-lg sm:text-xl font-semibold leading-[1.9] text-[var(--text-primary)] whitespace-pre-line">
                <MathRichText text={currentReviewItem.question.questionText} />
              </h2>

              <QuestionVisuals media={currentReviewItem.question.media} />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {optionPermutation.map((originalIdx) => {
                  const opt = currentReviewItem.question.options[originalIdx];
                  const answered = selectedOptionIdx !== null;
                  const isCorrect = originalIdx === currentReviewItem.question.correctIndex;
                  const isPicked = originalIdx === selectedOptionIdx;
                  let cls =
                    'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--accent-ink)]';
                  if (answered) {
                    if (isCorrect) {
                      cls = 'border-[var(--success)] bg-[var(--success-soft)] text-[var(--success-text)]';
                    } else if (isPicked) {
                      cls = 'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger-text)]';
                    } else {
                      cls = 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] opacity-70';
                    }
                  }
                  return (
                    <button
                      key={`${currentReviewItem.question.id}-${originalIdx}`}
                      type="button"
                      disabled={answered}
                      onClick={() => setSelectedOptionIdx(originalIdx)}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-right text-sm font-medium transition-colors cursor-pointer ${cls}`}
                    >
                      <span className="leading-relaxed">
                        <MathRichText text={opt} />
                      </span>
                      {answered && isCorrect && (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--success-ink)]" aria-hidden="true" />
                      )}
                      {answered && !isCorrect && isPicked && (
                        <XCircle className="w-4 h-4 shrink-0 text-[var(--danger-ink)]" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>

              {selectedOptionIdx !== null && (
                <div className="pt-5 border-t border-[var(--border-hairline)] space-y-4">
                  <p className="text-sm leading-[1.9] text-[var(--text-secondary)]">
                    <MathRichText text={currentReviewItem.question.explanation} />
                  </p>
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[var(--text-muted)]">
                      چقدر راحت این پاسخ را به خاطر آوردید؟ (کلیدهای ۱ تا ۴)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {RATING_BUTTONS.map((btn) => (
                        <button
                          key={btn.quality}
                          type="button"
                          disabled={isRating}
                          onClick={() => void handleRate(btn.quality)}
                          className={`min-h-[48px] rounded-xl border px-3 py-2.5 text-center transition-opacity cursor-pointer disabled:opacity-60 ${btn.tone}`}
                        >
                          <span className="block text-xs font-bold">
                            {btn.label} ({btn.keyHint})
                          </span>
                          <span className="block mt-0.5 text-[11px] opacity-85">
                            {previewNextIntervalLabel(
                              currentReviewItem.state,
                              currentReviewItem.state?.profileId ?? 'preview',
                              currentReviewItem.question.id,
                              btn.quality
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </article>
          ) : (
            /* Flashcard Flip Mode */
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setIsFlipped((prev) => !prev)}
                className="w-full min-h-[280px] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-10 shadow-[var(--card-shadow)] flex flex-col justify-between text-right transition-colors hover:border-[var(--accent-ink)]/50 cursor-pointer"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] w-full">
                  <span className="font-semibold text-[var(--accent-ink)]">
                    {isFlipped ? 'پاسخ و توضیح' : 'پرسش (برای چرخش کلیک کنید یا Space بزنید)'}
                  </span>
                  <span className="tabular-nums">
                    {formatPersianNumber(safeIndex + 1)} / {formatPersianNumber(queueItems.length)}
                  </span>
                </div>

                {!isFlipped ? (
                  <div className="my-auto py-6">
                    <h2 className="font-serif text-xl sm:text-2xl font-semibold leading-[1.9] text-[var(--text-primary)] whitespace-pre-line">
                      <MathRichText text={currentReviewItem.question.questionText} />
                    </h2>
                  </div>
                ) : (
                  <div className="my-auto py-6 space-y-4">
                    <p className="text-base sm:text-lg font-bold text-[var(--success-ink)]">
                      پاسخ صحیح:{' '}
                      <MathRichText
                        text={
                          currentReviewItem.question.options[
                            currentReviewItem.question.correctIndex
                          ]
                        }
                      />
                    </p>
                    <p className="text-sm leading-[1.9] text-[var(--text-secondary)]">
                      <MathRichText text={currentReviewItem.question.explanation} />
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] border-t border-[var(--border-hairline)] pt-3 w-full">
                  <span>{currentReviewItem.question.category}</span>
                  <span>
                    {currentReviewItem.state
                      ? LEITNER_BOX_LABELS[currentReviewItem.state.box].title
                      : 'کارت جدید'}
                  </span>
                </div>
              </button>

              {isFlipped && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {RATING_BUTTONS.map((btn) => (
                    <button
                      key={btn.quality}
                      type="button"
                      disabled={isRating}
                      onClick={() => void handleRate(btn.quality)}
                      className={`rounded-xl border px-3 py-3 text-center transition-opacity cursor-pointer disabled:opacity-60 ${btn.tone}`}
                    >
                      <span className="block text-xs font-bold">
                        {btn.label} ({btn.keyHint})
                      </span>
                      <span className="block mt-0.5 text-[11px] opacity-85">
                        {previewNextIntervalLabel(
                          currentReviewItem.state,
                          currentReviewItem.state?.profileId ?? 'preview',
                          currentReviewItem.question.id,
                          btn.quality
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Bookmarks & Collections Tab */}
      {activeTab === 'bookmarks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <aside className="lg:col-span-4 space-y-4">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--card-shadow)] space-y-2">
              <h2 className="text-xs font-bold text-[var(--text-primary)] px-2 pb-1">
                فهرست مجموعه‌ها
              </h2>
              <button
                type="button"
                onClick={() => setSelectedCollectionId('ALL')}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium cursor-pointer ${
                  selectedCollectionId === 'ALL'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span>همه نشانک‌ها</span>
                <span className="tabular-nums">{formatPersianNumber(activeBookmarks.length)}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedCollectionId('UNGROUPED')}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium cursor-pointer ${
                  selectedCollectionId === 'UNGROUPED'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span>دسته‌بندی‌نشده</span>
                <span className="tabular-nums">
                  {formatPersianNumber(
                    activeBookmarks.filter((b) => b.collectionIds.length === 0).length
                  )}
                </span>
              </button>
              {activeCollections.map((col) => {
                const count = activeBookmarks.filter((b) =>
                  b.collectionIds.includes(col.id)
                ).length;
                return (
                  <div
                    key={col.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs transition-colors ${
                      selectedCollectionId === col.id
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCollectionId(col.id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-right font-medium cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{backgroundColor: col.color}}
                        aria-hidden="true"
                      />
                      <span className="truncate">{col.name}</span>
                    </button>
                    <span className="tabular-nums text-[var(--text-muted)]">
                      {formatPersianNumber(count)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void onDeleteCollection(col.id);
                        if (selectedCollectionId === col.id) setSelectedCollectionId('ALL');
                      }}
                      title="حذف مجموعه"
                      aria-label={`حذف مجموعه ${col.name}`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--danger-ink)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={handleCreateCollectionSubmit}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--card-shadow)] space-y-3"
            >
              <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <FolderPlus className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>ساخت مجموعه جدید</span>
              </h3>
              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="نام مجموعه (مثلاً تاریخ معاصر)"
                maxLength={60}
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:outline-none"
              />
              <input
                type="text"
                value={newColDesc}
                onChange={(e) => setNewColDesc(e.target.value)}
                placeholder="توضیح کوتاه (اختیاری)"
                maxLength={200}
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {COLLECTION_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setNewColColor(color)}
                      aria-label="انتخاب رنگ مجموعه"
                      className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                        newColColor === color ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'
                      }`}
                      style={{backgroundColor: color}}
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={colCreating || newColName.trim().length < 2}
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  ایجاد
                </button>
              </div>
            </form>
          </aside>

          <section className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5 shadow-[var(--card-shadow)]">
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  {currentCollectionTitle}
                </h2>
                <p className="text-xs text-[var(--text-muted)] tabular-nums">
                  {formatPersianNumber(filteredBookmarks.length)} سوال نشان‌شده
                </p>
              </div>
              {filteredBookmarks.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onStartCollectionQuiz(currentBookmarkQuestionIds, currentCollectionTitle)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>آزمون از این مجموعه</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onPrintCollection(currentBookmarkQuestionIds, currentCollectionTitle)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>چاپ برگه آزمون</span>
                  </button>
                </div>
              )}
            </div>

            {filteredBookmarks.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)] shadow-[var(--card-shadow)]">
                هنوز سوالی در این مجموعه نشان‌گذاری نشده است. هنگام تمرین روی دکمه «نشان‌گذاری» کلیک کنید.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredBookmarks.map((b) => {
                  const q = questionMap.get(b.questionId);
                  if (!q) return null;
                  const state = reviewStateMap.get(q.id);
                  return (
                    <article
                      key={b.id}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-[var(--card-shadow)] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                        <div className="flex flex-wrap items-center gap-2">
                          {q.code && <QuestionCodeBadge code={q.code} compact={true} />}
                          <span className="font-medium text-[var(--accent-ink)]">{q.category}</span>
                          <DifficultyBadge difficulty={q.difficulty} compact={true} />
                          {state && <span>· {LEITNER_BOX_LABELS[state.box].title}</span>}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onPracticeQuestion(q)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer"
                          >
                            <Play className="w-3 h-3" aria-hidden="true" />
                            <span>تمرین</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void onToggleBookmark(q.id)}
                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--danger-ink)] cursor-pointer"
                            title="حذف نشانک"
                            aria-label="حذف نشانک"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-sm font-medium leading-7 text-[var(--text-primary)]">
                        <MathRichText text={q.questionText} />
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Personal Notes Tab */}
      {activeTab === 'notes' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="search"
              value={noteFilter}
              onChange={(e) => setNoteFilter(e.target.value)}
              placeholder="جستجو در متن یادداشت‌ها یا سوالات..."
              className="w-full sm:max-w-sm h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs text-[var(--text-primary)] focus:outline-none"
            />
          </div>

          {filteredNotes.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)] shadow-[var(--card-shadow)]">
              هنوز یادداشتی ثبت نکرده‌اید. در حین تمرین می‌توانید برای هر سوال یادداشت شخصی بنویسید.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredNotes.map((n) => {
                const q = questionMap.get(n.questionId);
                if (!q) return null;
                const isEditing = editingNoteQId === q.id;
                return (
                  <article
                    key={n.id}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {q.code && <QuestionCodeBadge code={q.code} compact={true} />}
                        <span className="text-[var(--accent-ink)] font-medium truncate">
                          {q.category}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPracticeQuestion(q)}
                        className="text-[var(--accent-ink)] hover:underline cursor-pointer shrink-0"
                      >
                        مشاهده سوال
                      </button>
                    </div>
                    <p className="text-xs font-medium text-[var(--text-secondary)] line-clamp-2 leading-6">
                      {q.questionText}
                    </p>
                    {isEditing ? (
                      <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                        <textarea
                          rows={3}
                          maxLength={2000}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-xs leading-6 text-[var(--text-primary)] focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingNoteQId(null)}
                            className="px-3 py-1.5 text-xs text-[var(--text-secondary)] cursor-pointer"
                          >
                            انصراف
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await onSaveNote(q.id, noteDraft);
                              setEditingNoteQId(null);
                            }}
                            className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                          >
                            ذخیره
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
                        <p className="text-xs leading-7 text-[var(--text-primary)] whitespace-pre-line">
                          {n.content}
                        </p>
                        <div className="flex items-center justify-end gap-3 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteQId(q.id);
                              setNoteDraft(n.content);
                            }}
                            className="text-[var(--accent-ink)] hover:underline cursor-pointer"
                          >
                            ویرایش
                          </button>
                          <button
                            type="button"
                            onClick={() => void onSaveNote(q.id, '')}
                            className="text-[var(--danger-ink)] hover:underline cursor-pointer"
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
