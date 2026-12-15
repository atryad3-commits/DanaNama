import {useCallback, useEffect, useRef, useState} from 'react';
import {Loader2, X} from 'lucide-react';
import {MotionConfig} from 'motion/react';
import {BackupSettingsView} from './components/BackupSettingsView';
import {CatalogView} from './components/CatalogView';
import {CommandPaletteModal} from './components/CommandPaletteModal';
import {CuratorHub} from './components/CuratorHub';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallControls';
import {QuizStage} from './components/QuizStage';
import {useAppTheme} from './hooks/useTheme';
import {
  DEFAULT_META,
  getAllQuestions,
  getMetaStats,
  indexedDbRepository,
  selectNextQuestion,
} from './db/indexedDb';
import {runBidirectionalNetworkSync, SyncReport} from './storage/networkSync';
import {
  AnswerRecord,
  CurationMethod,
  DifficultyLevel,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionOrigin,
  QuizSelectionMode,
  UserKnowledgeMeta,
} from './types/knowledge';
import {formatPersianNumber} from './utils/importExport';

type AppView = 'quiz' | 'catalog' | 'curate' | 'backup';

export default function App() {
  const {theme, setTheme} = useAppTheme();
  const [isReady, setIsReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<AppView>('quiz');

  const [questions, setQuestions] = useState<KnowledgeQuestion[]>([]);
  const [meta, setMeta] = useState<UserKnowledgeMeta>(DEFAULT_META);

  const [selectedCategory, setSelectedCategory] = useState<QuestionCategory | 'ALL'>('ALL');
  const [selectedDifficulty, setSelectedDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [selectionMode, setSelectionMode] = useState<QuizSelectionMode>(
    QuizSelectionMode.UnseenFirst
  );
  const [currentQuestionId, setCurrentQuestionId] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [autoCurateBanner, setAutoCurateBanner] = useState<string | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  const autoCurateAttemptedRef = useRef(false);
  const autoSyncTimerRef = useRef<number | null>(null);
  const questionsRef = useRef<KnowledgeQuestion[]>(questions);

  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  const scheduleAutoNetworkSync = useCallback((enabled: boolean) => {
    if (!enabled || typeof navigator === 'undefined' || !navigator.onLine) return;
    if (autoSyncTimerRef.current) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(async () => {
      try {
        await runBidirectionalNetworkSync();
        const [refreshedQuestions, refreshedMeta] = await Promise.all([
          getAllQuestions(),
          getMetaStats(),
        ]);
        setQuestions(refreshedQuestions);
        setMeta(refreshedMeta);
      } catch {
        // Silent background sync retry on next change or manual sync
      }
    }, 1500);
  }, []);

  const presentQuestion = useCallback(
    async (
      pool: KnowledgeQuestion[],
      category: QuestionCategory | 'ALL',
      difficulty: DifficultyLevel | 'ALL',
      mode: QuizSelectionMode,
      excludeId?: string | null,
      specificQuestion?: KnowledgeQuestion
    ) => {
      const target = specificQuestion
        ? {question: specificQuestion, fallbackReason: undefined}
        : selectNextQuestion(pool, {category, difficulty, mode, excludeId});

      setFallbackNotice(target.fallbackReason ?? null);

      if (!target.question) {
        setCurrentQuestionId(null);
        return;
      }

      const updated = await indexedDbRepository.incrementShown(target.question.id);
      if (updated) {
        setQuestions((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
        setCurrentQuestionId(updated.id);
      } else {
        setCurrentQuestionId(target.question.id);
      }
    },
    []
  );

  const runWebCuration = useCallback(
    async (params: {
      method?: CurationMethod;
      category: QuestionCategory | 'ALL';
      difficulty?: DifficultyLevel | 'ALL';
      topic?: string;
      count: number;
      preferDirectWiki?: boolean;
      preferPersianOnly?: boolean;
      extraExcludeHashes?: string[];
      signal?: AbortSignal;
    }) => {
      const currentPool = questionsRef.current;
      const excludeHints = currentPool.slice(0, 60).map((q) => q.questionText);
      const excludeHashes = Array.from(
        new Set([
          ...currentPool.map((q) => q.hash),
          ...(params.extraExcludeHashes ?? []),
        ])
      ).slice(0, 2500);

      const response = await fetch('/api/questions/curate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        signal: params.signal,
        body: JSON.stringify({
          method: params.method ?? CurationMethod.MultiModelAuto,
          category: params.category,
          difficulty: params.difficulty ?? 'ALL',
          topic: params.topic,
          count: params.count,
          excludeHints,
          excludeHashes,
          preferDirectWiki: params.preferDirectWiki ?? false,
          preferPersianOnly: params.preferPersianOnly ?? false,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'خطا در دریافت سوالات از سرور');
      }

      const incoming: NewQuestionInput[] = (data.questions ?? []).map(
        (item: NewQuestionInput) => ({
          ...item,
          origin: QuestionOrigin.AutoWeb,
        })
      );

      const stored = await indexedDbRepository.addQuestions(incoming);
      const refreshed = await indexedDbRepository.getActiveQuestions();
      questionsRef.current = refreshed;
      setQuestions(refreshed);

      const updatedMeta = await indexedDbRepository.updateMeta({
        lastAutoCurateAt: new Date().toISOString(),
      });
      setMeta(updatedMeta);
      scheduleAutoNetworkSync(updatedMeta.autoNetworkSync);

      return {
        added: stored.added,
        skippedDuplicates: stored.skippedDuplicates,
        groundingSources: data.groundingSources ?? [],
        usedMethods: Array.isArray(data.usedMethods) ? (data.usedMethods as string[]) : [],
        quotaHit: Boolean(data.quotaHit),
        duplicatesFilteredOnServer: Number(data.duplicatesFilteredOnServer ?? 0),
      };
    },
    [scheduleAutoNetworkSync]
  );

  // Initial database bootstrap & schema migration + first random question
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const {questions: initialQuestions, meta: initialMeta} =
          await indexedDbRepository.initialize();
        if (cancelled) return;
        setQuestions(initialQuestions);
        setMeta(initialMeta);
        setSelectionMode(initialMeta.preferredMode ?? QuizSelectionMode.UnseenFirst);
        await presentQuestion(
          initialQuestions,
          'ALL',
          'ALL',
          initialMeta.preferredMode ?? QuizSelectionMode.UnseenFirst,
          null
        );
        setIsReady(true);
      } catch (err) {
        if (!cancelled) {
          setInitError(
            err instanceof Error ? err.message : 'خطا در راه‌اندازی دیتابیس محلی'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [presentQuestion]);

  // Automatic periodic curation when opted-in by user and interval elapsed
  useEffect(() => {
    if (!isReady || autoCurateAttemptedRef.current) return;
    if (!meta.autoCurateEnabled || typeof navigator === 'undefined' || !navigator.onLine) {
      return;
    }

    const intervalMs = (meta.autoCurateIntervalHours || 24) * 60 * 60 * 1000;
    const lastRun = meta.lastAutoCurateAt ? new Date(meta.lastAutoCurateAt).getTime() : null;
    if (lastRun === null || Date.now() - lastRun < intervalMs) return;

    autoCurateAttemptedRef.current = true;

    const timer = window.setTimeout(async () => {
      try {
        const res = await runWebCuration({
          method: CurationMethod.MultiModelAuto,
          category: 'ALL',
          difficulty: 'ALL',
          count: 3,
        });
        if (res.added.length > 0) {
          setAutoCurateBanner(
            `بانک سوالات به‌طور خودکار با ${formatPersianNumber(res.added.length)} سوال تازه از منابع آنلاین ارتقا یافت.`
          );
        }
      } catch {
        const updated = await indexedDbRepository.updateMeta({
          lastAutoCurateAt: new Date().toISOString(),
        });
        setMeta(updated);
      }
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [
    isReady,
    meta.autoCurateEnabled,
    meta.autoCurateIntervalHours,
    meta.lastAutoCurateAt,
    runWebCuration,
  ]);

  const currentQuestion = questions.find((q) => q.id === currentQuestionId) ?? null;

  const handleSelectAnswer = async (
    questionId: string,
    optionIndex: number
  ): Promise<AnswerRecord> => {
    const res = await indexedDbRepository.recordAnswer(questionId, optionIndex);
    setQuestions((prev) => prev.map((q) => (q.id === res.question.id ? res.question : q)));
    setMeta(res.meta);
    scheduleAutoNetworkSync(res.meta.autoNetworkSync);
    return res.answerRecord;
  };

  const handleCorrectQuestion = async (
    updated: KnowledgeQuestion,
    recalculatePastAnswers: boolean
  ) => {
    const res = await indexedDbRepository.correctQuestion(updated, recalculatePastAnswers);
    setQuestions((prev) => prev.map((q) => (q.id === res.question.id ? res.question : q)));
    setMeta(res.meta);
    scheduleAutoNetworkSync(res.meta.autoNetworkSync);
  };

  const handleNextQuestion = async () => {
    await presentQuestion(
      questions,
      selectedCategory,
      selectedDifficulty,
      selectionMode,
      currentQuestionId
    );
  };

  const handleChangeCategory = async (category: QuestionCategory | 'ALL') => {
    setSelectedCategory(category);
    await presentQuestion(
      questions,
      category,
      selectedDifficulty,
      selectionMode,
      currentQuestionId
    );
  };

  const handleChangeDifficulty = async (difficulty: DifficultyLevel | 'ALL') => {
    setSelectedDifficulty(difficulty);
    await presentQuestion(
      questions,
      selectedCategory,
      difficulty,
      selectionMode,
      currentQuestionId
    );
  };

  const handleChangeMode = async (mode: QuizSelectionMode) => {
    setSelectionMode(mode);
    const updatedMeta = await indexedDbRepository.updateMeta({preferredMode: mode});
    setMeta(updatedMeta);
    await presentQuestion(
      questions,
      selectedCategory,
      selectedDifficulty,
      mode,
      currentQuestionId
    );
  };

  const handleUpdateDailyGoal = async (dailyGoal: number) => {
    const safeGoal = Math.min(200, Math.max(1, Math.trunc(dailyGoal)));
    const updatedMeta = await indexedDbRepository.updateMeta({dailyGoal: safeGoal});
    setMeta(updatedMeta);
  };

  const handleStartFilteredQuiz = async (
    category: QuestionCategory | 'ALL',
    difficulty: DifficultyLevel | 'ALL'
  ) => {
    setSelectedCategory(category);
    setSelectedDifficulty(difficulty);
    setActiveView('quiz');
    await presentQuestion(questions, category, difficulty, selectionMode, currentQuestionId);
  };

  const handlePracticeSingleQuestion = async (q: KnowledgeQuestion) => {
    setSelectedCategory(q.category);
    setSelectedDifficulty(q.difficulty);
    setActiveView('quiz');
    await presentQuestion(questions, q.category, q.difficulty, selectionMode, null, q);
  };

  const handleDeleteQuestion = async (questionId: string) => {
    await indexedDbRepository.softDeleteQuestion(questionId);
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    if (currentQuestionId === questionId) {
      await presentQuestion(refreshed, selectedCategory, selectedDifficulty, selectionMode, null);
    }
  };

  const handleAddManualQuestions = async (inputs: NewQuestionInput[]) => {
    const res = await indexedDbRepository.addQuestions(inputs);
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    return res;
  };

  const handleToggleAutoCurate = async (enabled: boolean) => {
    const updated = await indexedDbRepository.updateMeta({
      autoCurateEnabled: enabled,
      lastAutoCurateAt:
        enabled && !meta.lastAutoCurateAt ? new Date().toISOString() : meta.lastAutoCurateAt,
    });
    setMeta(updated);
  };

  const handleRunNetworkSync = async (customServerUrl?: string): Promise<SyncReport> => {
    const report = await runBidirectionalNetworkSync(customServerUrl);
    const [refreshedQuestions, refreshedMeta] = await Promise.all([
      indexedDbRepository.getActiveQuestions(),
      indexedDbRepository.getMeta(),
    ]);
    setQuestions(refreshedQuestions);
    setMeta(refreshedMeta);
    if (!currentQuestionId && refreshedQuestions.length > 0) {
      await presentQuestion(
        refreshedQuestions,
        selectedCategory,
        selectedDifficulty,
        selectionMode,
        null
      );
    }
    return report;
  };

  const handleToggleAutoSync = async (enabled: boolean) => {
    const updated = await indexedDbRepository.updateMeta({autoNetworkSync: enabled});
    setMeta(updated);
    if (enabled) {
      scheduleAutoNetworkSync(true);
    }
  };

  const handleRestoreBackup = async (
    payload: KnowledgeBackupPayload,
    strategy: 'merge' | 'replace'
  ) => {
    const res = await indexedDbRepository.restoreBackup(payload, strategy);
    const [refreshedQuestions, refreshedMeta] = await Promise.all([
      indexedDbRepository.getActiveQuestions(),
      indexedDbRepository.getMeta(),
    ]);
    setQuestions(refreshedQuestions);
    setMeta(refreshedMeta);
    await presentQuestion(
      refreshedQuestions,
      'ALL',
      'ALL',
      refreshedMeta.preferredMode,
      null
    );
    return res;
  };

  if (initError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-canvas)]">
        <div className="max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center shadow-[var(--card-shadow)]">
          <h1 className="font-serif text-lg font-bold text-[var(--text-primary)]">
            خطا در دسترسی به دیتابیس محلی
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">{initError}</p>
        </div>
      </div>
    );
  }

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
          <span>در حال آماده‌سازی بانک دانش...</span>
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-150">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--header-bg)] backdrop-blur-md">
        <div className="w-full px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveView('quiz')}
            className="font-serif text-xl font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            دانانما
          </button>

          <nav
            aria-label="ناوبری اصلی"
            className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveView('quiz')}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeView === 'quiz'
                  ? 'border-[var(--accent-ink)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              آزمون تصادفی
            </button>
            <button
              type="button"
              onClick={() => setActiveView('catalog')}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeView === 'catalog'
                  ? 'border-[var(--accent-ink)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              دسته‌بندی‌ها
            </button>
            <button
              type="button"
              onClick={() => setActiveView('curate')}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeView === 'curate'
                  ? 'border-[var(--accent-ink)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              ارتقای بانک
            </button>
            <button
              type="button"
              onClick={() => setActiveView('backup')}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeView === 'backup'
                  ? 'border-[var(--accent-ink)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              شبکه و پشتیبان
            </button>
          </nav>

          <div className="shrink-0">
            <PWAInstallButton onInstalledFallbackClick={() => setActiveView('curate')} />
          </div>
        </div>
      </header>

      {autoCurateBanner && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 sm:px-6 lg:px-10 py-2.5">
          <div className="w-full flex items-center justify-between gap-4 text-xs text-[var(--text-primary)]">
            <span>{autoCurateBanner}</span>
            <button
              type="button"
              onClick={() => setAutoCurateBanner(null)}
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="بستن اعلان"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeView === 'quiz' && (
          <QuizStage
            questions={questions}
            meta={meta}
            currentQuestion={currentQuestion}
            selectedCategory={selectedCategory}
            selectedDifficulty={selectedDifficulty}
            selectionMode={selectionMode}
            fallbackNotice={fallbackNotice}
            theme={theme}
            onChangeTheme={setTheme}
            onChangeCategory={handleChangeCategory}
            onChangeDifficulty={handleChangeDifficulty}
            onChangeMode={handleChangeMode}
            onUpdateDailyGoal={handleUpdateDailyGoal}
            onSelectAnswer={handleSelectAnswer}
            onCorrectQuestion={handleCorrectQuestion}
            onNextQuestion={handleNextQuestion}
            onNavigateCurator={() => setActiveView('curate')}
            onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          />
        )}

        {activeView === 'catalog' && (
          <CatalogView
            questions={questions}
            meta={meta}
            onStartFilteredQuiz={handleStartFilteredQuiz}
            onPracticeSingleQuestion={handlePracticeSingleQuestion}
            onCorrectQuestion={handleCorrectQuestion}
            onDeleteQuestion={handleDeleteQuestion}
          />
        )}

        {activeView === 'curate' && (
          <CuratorHub
            meta={meta}
            questions={questions}
            totalQuestions={questions.length}
            onCurateFromWeb={runWebCuration}
            onAddManualQuestions={handleAddManualQuestions}
            onToggleAutoCurate={handleToggleAutoCurate}
          />
        )}

        {activeView === 'backup' && (
          <BackupSettingsView
            questions={questions}
            meta={meta}
            theme={theme}
            onChangeTheme={setTheme}
            onExportBackup={indexedDbRepository.exportBackup}
            onRestoreBackup={handleRestoreBackup}
            onRunNetworkSync={handleRunNetworkSync}
            onToggleAutoSync={handleToggleAutoSync}
          />
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] py-5 px-4 sm:px-6 lg:px-10 text-xs text-[var(--text-muted)]">
        <div className="w-full flex flex-wrap items-center justify-between gap-4">
          <span>دانانما — دستیار دسکتاپ افزایش اطلاعات عمومی</span>
          <span className="tabular-nums">
            دیتابیس نسخه {formatPersianNumber(meta.schemaVersion)} ({formatPersianNumber(questions.length)} پرسش فعال)
          </span>
        </div>
      </footer>

      {isCommandPaletteOpen && (
        <CommandPaletteModal
          questions={questions}
          theme={theme}
          onChangeTheme={setTheme}
          onClose={() => setIsCommandPaletteOpen(false)}
          onNavigateView={(view) => setActiveView(view)}
          onStartFilteredQuiz={handleStartFilteredQuiz}
          onPracticeQuestion={handlePracticeSingleQuestion}
        />
      )}

      <OfflineIndicator />
    </div>
    </MotionConfig>
  );
}
