import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Loader2} from 'lucide-react';
import {MotionConfig} from 'motion/react';
import {AppShell, ShellAppView} from './components/AppShell';
import {BackupSettingsView} from './components/BackupSettingsView';
import {CatalogView} from './components/CatalogView';
import {CommandPaletteModal} from './components/CommandPaletteModal';
import {CuratorHub} from './components/CuratorHub';
import {DashboardView} from './components/DashboardView';
import {ExamsHubView} from './components/ExamsHubView';
import {OfflineIndicator} from './components/PWAInstallControls';
import {PrintableExamView} from './components/PrintableExamView';
import {ProfileGateView} from './components/ProfileGateView';
import {ProfileView} from './components/ProfileView';
import {QuizStage} from './components/QuizStage';
import {QuestionEditorModal} from './components/QuestionEditorModal';
import {ReviewAndBookmarksView} from './components/ReviewAndBookmarksView';
import {SearchAndEditView} from './components/SearchAndEditView';
import {useAppTheme} from './hooks/useTheme';
import {
  clearProfileHistory,
  createProfile,
  DEFAULT_META,
  deleteExamSession,
  deleteProfile,
  deleteStudyCollection,
  getAllQuestions,
  getLegacyDeviceHistoryStats,
  getMetaStats,
  getProfileHistory,
  indexedDbRepository,
  LegacyDeviceHistoryStats,
  listBookmarksByProfile,
  listExamSessionsByProfile,
  listProfiles,
  listQuestionNotesByProfile,
  listReviewStatesByProfile,
  listStudyCollectionsByProfile,
  pruneOrphanedProfileHistory,
  recordProfileAnswer,
  recordReviewFromAnswer,
  recordReviewRating,
  resetProfileStreak,
  saveExamSession,
  saveQuestionNote,
  saveQuestionStudyGuide,
  selectNextQuestion,
  setBookmarkCollections,
  syncProfileHistoryOnQuestionCorrection,
  toggleBookmark,
  touchProfileLastActive,
  updateProfile,
  upsertStudyCollection,
  verifyProfilePin,
} from './db/indexedDb';
import {runBidirectionalNetworkSync, SyncReport} from './storage/networkSync';
import {resolveApiUrl} from './utils/apiBase';
import {
  AnswerRecord,
  BookmarkRecord,
  CreateProfileInput,
  CurationMethod,
  DifficultyLevel,
  ExamSessionRecord,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  LocalUserProfile,
  NewQuestionInput,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  QuestionNoteRecord,
  QuestionOrigin,
  QuizSelectionMode,
  ReviewQuality,
  ReviewStateRecord,
  StudyCollectionRecord,
  StudyGuideCache,
  UpdateProfileInput,
  UserKnowledgeMeta,
} from './types/knowledge';
import {buildProfileQuestionStatsMap, ProfileQuestionStats} from './utils/analytics';
import {formatPersianNumber} from './utils/importExport';
import {
  loadActiveProfileId,
  saveActiveProfileId,
} from './utils/profileSecurity';
import {findQuestionByCode, parseQuestionCodeFromHash} from './utils/questionCode';
import {buildQuestionSearchIndex} from './utils/questionSearch';

type AppView = ShellAppView;

export default function App() {
  const {theme, setTheme} = useAppTheme();
  const [isReady, setIsReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<AppView>('dashboard');

  const [questions, setQuestions] = useState<KnowledgeQuestion[]>([]);
  const [meta, setMeta] = useState<UserKnowledgeMeta>(DEFAULT_META);

  const [selectedCategories, setSelectedCategories] = useState<QuestionCategory[]>([]);
  const [selectedDifficulty, setSelectedDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [selectionMode, setSelectionMode] = useState<QuizSelectionMode>(
    QuizSelectionMode.Random
  );
  const [currentQuestionId, setCurrentQuestionId] = useState<string | null>(null);
  const [presentationNonce, setPresentationNonce] = useState(0);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [autoCurateBanner, setAutoCurateBanner] = useState<string | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [searchSeedQuery, setSearchSeedQuery] = useState('');
  const [globalEditingQuestion, setGlobalEditingQuestion] = useState<KnowledgeQuestion | null>(null);

  const [profiles, setProfiles] = useState<LocalUserProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<LocalUserProfile | null>(null);
  const [profileHistory, setProfileHistory] = useState<ProfileAnswerHistoryEntry[]>([]);
  const [examSessions, setExamSessions] = useState<ExamSessionRecord[]>([]);
  const [reviewStates, setReviewStates] = useState<ReviewStateRecord[]>([]);
  const [studyCollections, setStudyCollections] = useState<StudyCollectionRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [questionNotes, setQuestionNotes] = useState<QuestionNoteRecord[]>([]);
  const [reviewInitialTab, setReviewInitialTab] = useState<
    'queue' | 'flashcard' | 'bookmarks' | 'notes'
  >('queue');
  const [printPreset, setPrintPreset] = useState<{questionIds: string[]; title: string} | null>(
    null
  );
  const [collectionQuizPreset, setCollectionQuizPreset] = useState<{
    questionIds: string[];
    title: string;
    nonce: number;
  } | null>(null);
  const [isExamRunning, setIsExamRunning] = useState(false);
  const [legacyStats, setLegacyStats] = useState<LegacyDeviceHistoryStats>({
    totalAnswered: 0,
    totalCorrect: 0,
    totalScore: 0,
    currentStreak: 0,
    bestStreak: 0,
    recordCount: 0,
  });

  const hadNativeFullscreenRef = useRef(false);
  const autoCurateAttemptedRef = useRef(false);
  const autoSyncTimerRef = useRef<number | null>(null);
  const recentQuestionIdsRef = useRef<string[]>([]);
  const questionsRef = useRef<KnowledgeQuestion[]>(questions);
  const activeProfileRef = useRef<LocalUserProfile | null>(activeProfile);
  const activeProfileStatsMapRef = useRef<Map<string, ProfileQuestionStats>>(new Map());

  const sharedSearchIndex = useMemo(() => buildQuestionSearchIndex(questions), [questions]);
  const activeProfileStatsMap = useMemo(
    () => buildProfileQuestionStatsMap(profileHistory),
    [profileHistory]
  );

  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);

  useEffect(() => {
    activeProfileRef.current = activeProfile;
  }, [activeProfile]);

  useEffect(() => {
    activeProfileStatsMapRef.current = activeProfileStatsMap;
  }, [activeProfileStatsMap]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (!activeProfile) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [activeProfile]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        hadNativeFullscreenRef.current = true;
      } else if (hadNativeFullscreenRef.current) {
        hadNativeFullscreenRef.current = false;
        setIsFocusMode(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const enterFocusMode = useCallback(async () => {
    setActiveView('quiz');
    setIsFocusMode(true);
    try {
      if (typeof document !== 'undefined' && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
    } catch {
      // Fullscreen API may be blocked in embedded frames; viewport focus mode still applies cleanly.
    }
  }, []);

  const exitFocusMode = useCallback(async () => {
    setIsFocusMode(false);
    hadNativeFullscreenRef.current = false;
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen exit errors
    }
  }, []);

  const toggleFocusMode = useCallback(() => {
    if (isFocusMode) {
      void exitFocusMode();
    } else {
      void enterFocusMode();
    }
  }, [isFocusMode, enterFocusMode, exitFocusMode]);

  useEffect(() => {
    if (activeView !== 'quiz' && isFocusMode) {
      void exitFocusMode();
    }
  }, [activeView, isFocusMode, exitFocusMode]);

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
      categories: QuestionCategory[],
      difficulty: DifficultyLevel | 'ALL',
      mode: QuizSelectionMode,
      excludeId?: string | null,
      specificQuestion?: KnowledgeQuestion
    ) => {
      const catSet = categories.length > 0 ? new Set(categories) : null;
      const matchingPoolSize = pool.filter(
        (q) =>
          !q.deletedAt &&
          (!catSet || catSet.has(q.category)) &&
          (difficulty === 'ALL' || q.difficulty === difficulty)
      ).length;

      const target = specificQuestion
        ? {question: specificQuestion, fallbackReason: undefined}
        : selectNextQuestion(pool, {
            categories,
            difficulty,
            mode,
            excludeId,
            recentIds: recentQuestionIdsRef.current,
            profileStatsMap: activeProfileRef.current
              ? activeProfileStatsMapRef.current
              : undefined,
          });

      setFallbackNotice(target.fallbackReason ?? null);

      if (!target.question) {
        setCurrentQuestionId(null);
        return;
      }

      const maxHistoryLen = Math.max(1, Math.min(matchingPoolSize - 1, 120));
      const nextRecent = recentQuestionIdsRef.current.filter((id) => id !== target.question!.id);
      nextRecent.push(target.question.id);
      if (nextRecent.length > maxHistoryLen) {
        recentQuestionIdsRef.current = nextRecent.slice(-maxHistoryLen);
      } else {
        recentQuestionIdsRef.current = nextRecent;
      }

      setPresentationNonce((n) => n + 1);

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

      const response = await fetch(resolveApiUrl('/api/questions/curate'), {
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
        skippedDuplicates: stored.skippedDuplicates + (stored.skippedSimilar ?? 0),
        groundingSources: data.groundingSources ?? [],
        usedMethods: Array.isArray(data.usedMethods) ? (data.usedMethods as string[]) : [],
        quotaHit: Boolean(data.quotaHit),
        duplicatesFilteredOnServer: Number(data.duplicatesFilteredOnServer ?? 0),
        qualityRejectedCount: Number(data.qualityRejectedCount ?? 0),
        qualityRejectionReasons:
          data.qualityRejectionReasons && typeof data.qualityRejectionReasons === 'object'
            ? (data.qualityRejectionReasons as Record<string, number>)
            : {},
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
        const [initialProfiles, initialLegacy] = await Promise.all([
          listProfiles(),
          getLegacyDeviceHistoryStats(),
        ]);
        if (cancelled) return;
        setQuestions(initialQuestions);
        setMeta(initialMeta);
        setProfiles(initialProfiles);
        setLegacyStats(initialLegacy);
        setSelectionMode(initialMeta.preferredMode ?? QuizSelectionMode.Random);

        const savedProfileId = loadActiveProfileId();
        const restoredProfile = savedProfileId
          ? initialProfiles.find((p) => p.id === savedProfileId) ?? null
          : null;
        if (restoredProfile) {
          const [hist, sessions, rStates, cols, bms, notes] = await Promise.all([
            getProfileHistory(restoredProfile.id),
            listExamSessionsByProfile(restoredProfile.id),
            listReviewStatesByProfile(restoredProfile.id),
            listStudyCollectionsByProfile(restoredProfile.id),
            listBookmarksByProfile(restoredProfile.id),
            listQuestionNotesByProfile(restoredProfile.id),
          ]);
          if (cancelled) return;
          activeProfileRef.current = restoredProfile;
          activeProfileStatsMapRef.current = buildProfileQuestionStatsMap(hist);
          setActiveProfile(restoredProfile);
          setProfileHistory(hist);
          setExamSessions(sessions);
          setReviewStates(rStates);
          setStudyCollections(cols);
          setBookmarks(bms);
          setQuestionNotes(notes);
        } else {
          if (savedProfileId) saveActiveProfileId(null);
          activeProfileRef.current = null;
          activeProfileStatsMapRef.current = new Map();
          setActiveProfile(null);
          setProfileHistory([]);
          setExamSessions([]);
          setReviewStates([]);
          setStudyCollections([]);
          setBookmarks([]);
          setQuestionNotes([]);
        }

        const initialCode =
          typeof window !== 'undefined' ? parseQuestionCodeFromHash(window.location.hash) : null;
        const hashTarget = initialCode
          ? findQuestionByCode(initialQuestions, initialCode)
          : null;
        await presentQuestion(
          initialQuestions,
          [],
          'ALL',
          initialMeta.preferredMode ?? QuizSelectionMode.Random,
          null,
          hashTarget ?? undefined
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

  // Direct link hash navigation (#q=DN-0001)
  useEffect(() => {
    if (!isReady) return;
    const onHashChange = () => {
      const code = parseQuestionCodeFromHash(window.location.hash);
      if (!code) return;
      const found = findQuestionByCode(questionsRef.current, code);
      if (!found) {
        setAutoCurateBanner(`سوالی با کد اختصاصی ${code} در بانک فعلی پیدا نشد.`);
        return;
      }
      setActiveView('quiz');
      void presentQuestion(
        questionsRef.current,
        [found.category],
        found.difficulty,
        selectionMode,
        null,
        found
      );
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [isReady, presentQuestion, selectionMode]);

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

  const currentQuestion = useMemo(
    () => questions.find((q) => q.id === currentQuestionId) ?? null,
    [questions, currentQuestionId]
  );

  const effectiveMeta = useMemo<UserKnowledgeMeta>(() => {
    if (!activeProfile) return meta;
    return {
      ...meta,
      totalScore: activeProfile.totalScore,
      currentStreak: activeProfile.currentStreak,
      bestStreak: activeProfile.bestStreak,
      totalAnswered: activeProfile.totalAnswered,
      totalCorrect: activeProfile.totalCorrect,
      dailyGoal: activeProfile.dailyGoal,
    };
  }, [meta, activeProfile]);

  const handleLoginProfile = async (profile: LocalUserProfile, pin?: string) => {
    if (profile.pinHash) {
      const ok = await verifyProfilePin(profile.id, pin ?? '');
      if (!ok) {
        throw new Error('رمز عبور واردشده نادرست است.');
      }
    }
    const touched = (await touchProfileLastActive(profile.id)) ?? profile;
    const [hist, sessions, rStates, cols, bms, notes] = await Promise.all([
      getProfileHistory(profile.id),
      listExamSessionsByProfile(profile.id),
      listReviewStatesByProfile(profile.id),
      listStudyCollectionsByProfile(profile.id),
      listBookmarksByProfile(profile.id),
      listQuestionNotesByProfile(profile.id),
    ]);
    saveActiveProfileId(profile.id);
    activeProfileRef.current = touched;
    activeProfileStatsMapRef.current = buildProfileQuestionStatsMap(hist);
    recentQuestionIdsRef.current = [];
    setActiveProfile(touched);
    setProfileHistory(hist);
    setExamSessions(sessions);
    setReviewStates(rStates);
    setStudyCollections(cols);
    setBookmarks(bms);
    setQuestionNotes(notes);
    setProfiles((prev) => {
      const next = prev.map((p) => (p.id === touched.id ? touched : p));
      return next.sort((a, b) =>
        (b.lastActiveAt || b.createdAt).localeCompare(a.lastActiveAt || a.createdAt)
      );
    });
    setActiveView('dashboard');
    await presentQuestion(
      questionsRef.current,
      selectedCategories,
      selectedDifficulty,
      selectionMode,
      null
    );
  };

  const handleCreateProfile = async (input: CreateProfileInput): Promise<LocalUserProfile> => {
    const created = await createProfile(input);
    const hist = await getProfileHistory(created.id);
    saveActiveProfileId(created.id);
    activeProfileRef.current = created;
    activeProfileStatsMapRef.current = buildProfileQuestionStatsMap(hist);
    recentQuestionIdsRef.current = [];
    setProfiles((prev) => [created, ...prev]);
    setActiveProfile(created);
    setProfileHistory(hist);
    setExamSessions([]);
    setReviewStates([]);
    setStudyCollections([]);
    setBookmarks([]);
    setQuestionNotes([]);
    setActiveView('dashboard');
    await presentQuestion(
      questionsRef.current,
      selectedCategories,
      selectedDifficulty,
      selectionMode,
      null
    );
    return created;
  };

  const handleLogoutProfile = () => {
    void exitFocusMode();
    saveActiveProfileId(null);
    activeProfileRef.current = null;
    activeProfileStatsMapRef.current = new Map();
    recentQuestionIdsRef.current = [];
    setIsExamRunning(false);
    setIsCommandPaletteOpen(false);
    setGlobalEditingQuestion(null);
    setActiveProfile(null);
    setProfileHistory([]);
    setExamSessions([]);
    setReviewStates([]);
    setStudyCollections([]);
    setBookmarks([]);
    setQuestionNotes([]);
    setActiveView('dashboard');
  };

  const handleUpdateActiveProfile = async (patch: UpdateProfileInput) => {
    if (!activeProfile) return;
    const updated = await updateProfile(activeProfile.id, patch);
    setActiveProfile(updated);
    setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    if (patch.dailyGoal !== undefined) {
      const updatedMeta = await indexedDbRepository.updateMeta({dailyGoal: updated.dailyGoal});
      setMeta(updatedMeta);
    }
  };

  const handleClearActiveProfileHistory = async (currentPin?: string) => {
    if (!activeProfile) return;
    const reset = await clearProfileHistory(activeProfile.id, currentPin);
    setActiveProfile(reset);
    activeProfileRef.current = reset;
    activeProfileStatsMapRef.current = new Map();
    setProfileHistory([]);
    setExamSessions([]);
    setProfiles((prev) => prev.map((p) => (p.id === reset.id ? reset : p)));
  };

  const handleSaveExamSession = async (
    session: ExamSessionRecord
  ): Promise<ExamSessionRecord> => {
    const saved = await saveExamSession(session);
    setExamSessions((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
    return saved;
  };

  const handleDeleteExamSession = async (sessionId: string): Promise<void> => {
    await deleteExamSession(sessionId);
    setExamSessions((prev) => prev.filter((s) => s.id !== sessionId));
  };

  const handlePruneOrphans = async (): Promise<number> => {
    if (!activeProfile) return 0;
    const {profile: updatedProfile, removedCount} = await pruneOrphanedProfileHistory(
      activeProfile.id
    );
    const refreshedHist = await getProfileHistory(activeProfile.id);
    const nextStatsMap = buildProfileQuestionStatsMap(refreshedHist);
    activeProfileRef.current = updatedProfile;
    activeProfileStatsMapRef.current = nextStatsMap;
    setActiveProfile(updatedProfile);
    setProfileHistory(refreshedHist);
    setProfiles((prev) =>
      prev.map((p) => (p.id === updatedProfile.id ? updatedProfile : p))
    );
    return removedCount;
  };

  const handleDeleteActiveProfile = async (currentPin?: string) => {
    if (!activeProfile) return;
    const targetId = activeProfile.id;
    await deleteProfile(targetId, currentPin);
    const refreshedProfiles = await listProfiles();
    setProfiles(refreshedProfiles);
    saveActiveProfileId(null);
    activeProfileRef.current = null;
    activeProfileStatsMapRef.current = new Map();
    recentQuestionIdsRef.current = [];
    setActiveProfile(null);
    setProfileHistory([]);
    setExamSessions([]);
    setReviewStates([]);
    setStudyCollections([]);
    setBookmarks([]);
    setQuestionNotes([]);
    setIsExamRunning(false);
    setActiveView('dashboard');
    const updatedLegacy = await getLegacyDeviceHistoryStats();
    setLegacyStats(updatedLegacy);
  };

  const handleSelectAnswer = async (
    questionId: string,
    optionIndex: number,
    options?: {negativeMarking?: boolean}
  ): Promise<AnswerRecord> => {
    const res = await indexedDbRepository.recordAnswer(questionId, optionIndex);
    setQuestions((prev) => prev.map((q) => (q.id === res.question.id ? res.question : q)));
    setMeta(res.meta);
    scheduleAutoNetworkSync(res.meta.autoNetworkSync);

    if (activeProfile) {
      const profRes = await recordProfileAnswer(
        activeProfile.id,
        res.question,
        optionIndex,
        res.answerRecord.answeredAt,
        options
      );
      setActiveProfile(profRes.profile);
      setProfiles((prev) =>
        prev.map((p) => (p.id === profRes.profile.id ? profRes.profile : p))
      );
      setProfileHistory((prev) => [profRes.entry, ...prev]);
      try {
        const nextReview = await recordReviewFromAnswer(
          activeProfile.id,
          questionId,
          profRes.entry.isCorrect
        );
        setReviewStates((prev) => [
          nextReview,
          ...prev.filter((r) => r.id !== nextReview.id),
        ]);
      } catch {
        // Non-blocking review scheduling update
      }
      return {
        ...res.answerRecord,
        isCorrect: profRes.entry.isCorrect,
        pointsEarned: profRes.entry.pointsEarned,
      };
    }

    return res.answerRecord;
  };

  const handleRateReview = async (questionId: string, quality: ReviewQuality) => {
    if (!activeProfile) return;
    const next = await recordReviewRating(activeProfile.id, questionId, quality);
    setReviewStates((prev) => [next, ...prev.filter((r) => r.id !== next.id)]);
  };

  const handleToggleBookmark = async (questionId: string) => {
    if (!activeProfile) return;
    const next = await toggleBookmark(activeProfile.id, questionId);
    setBookmarks((prev) => {
      const rest = prev.filter((b) => b.id !== next.id);
      return next.deletedAt ? rest : [next, ...rest];
    });
  };

  const handleSetBookmarkCollections = async (questionId: string, collectionIds: string[]) => {
    if (!activeProfile) return;
    const next = await setBookmarkCollections(activeProfile.id, questionId, collectionIds);
    setBookmarks((prev) => [next, ...prev.filter((b) => b.id !== next.id)]);
  };

  const handleCreateCollection = async (
    name: string,
    description?: string,
    color?: string
  ): Promise<StudyCollectionRecord> => {
    if (!activeProfile) {
      throw new Error('پروفایل فعالی انتخاب نشده است.');
    }
    const created = await upsertStudyCollection({
      profileId: activeProfile.id,
      name,
      description,
      color,
    });
    setStudyCollections((prev) => [...prev.filter((c) => c.id !== created.id), created]);
    return created;
  };

  const handleDeleteCollection = async (collectionId: string) => {
    if (!activeProfile) return;
    await deleteStudyCollection(collectionId, activeProfile.id);
    setStudyCollections((prev) => prev.filter((c) => c.id !== collectionId));
    setBookmarks((prev) =>
      prev.map((b) =>
        b.collectionIds.includes(collectionId)
          ? {...b, collectionIds: b.collectionIds.filter((id) => id !== collectionId)}
          : b
      )
    );
  };

  const handleSaveNote = async (questionId: string, content: string) => {
    if (!activeProfile) return;
    const next = await saveQuestionNote(activeProfile.id, questionId, content);
    setQuestionNotes((prev) => {
      const rest = prev.filter((n) => n.id !== next.id);
      return next.deletedAt ? rest : [next, ...rest];
    });
  };

  const handleSaveStudyGuide = async (
    questionId: string,
    partial: Partial<Omit<StudyGuideCache, 'updatedAt'>>
  ) => {
    const updated = await saveQuestionStudyGuide(questionId, partial);
    if (updated) {
      setQuestions((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
    }
  };

  const handleResetStreak = async (): Promise<void> => {
    const currentId = activeProfileRef.current?.id;
    if (!currentId) return;
    const updated = await resetProfileStreak(currentId);
    setMeta((prev) => (prev.currentStreak === 0 ? prev : {...prev, currentStreak: 0}));
    if (updated) {
      activeProfileRef.current = updated;
      setActiveProfile(updated);
      setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    }
  };

  const handleCorrectQuestion = async (
    updated: KnowledgeQuestion,
    recalculatePastAnswers: boolean
  ) => {
    const previous = questionsRef.current.find((q) => q.id === updated.id);
    const oldDifficulty = previous?.difficulty ?? updated.difficulty;
    const res = await indexedDbRepository.correctQuestion(updated, recalculatePastAnswers);
    setQuestions((prev) => prev.map((q) => (q.id === res.question.id ? res.question : q)));
    setMeta(res.meta);

    await syncProfileHistoryOnQuestionCorrection(
      res.question,
      oldDifficulty,
      recalculatePastAnswers
    );
    const refreshedProfiles = await listProfiles();
    setProfiles(refreshedProfiles);
    if (activeProfile) {
      const updatedActive = refreshedProfiles.find((p) => p.id === activeProfile.id) ?? activeProfile;
      setActiveProfile(updatedActive);
      const refreshedHist = await getProfileHistory(activeProfile.id);
      setProfileHistory(refreshedHist);
    }

    scheduleAutoNetworkSync(res.meta.autoNetworkSync);
  };

  const handleNextQuestion = async () => {
    await presentQuestion(
      questions,
      selectedCategories,
      selectedDifficulty,
      selectionMode,
      currentQuestionId
    );
  };

  const handleApplyQuizSelection = async (
    categories: QuestionCategory[],
    difficulty: DifficultyLevel | 'ALL',
    forceRandom = false
  ) => {
    const nextCategories = Array.from(new Set(categories));
    setSelectedCategories(nextCategories);
    setSelectedDifficulty(difficulty);
    recentQuestionIdsRef.current = [];
    let activeMode = selectionMode;
    if (forceRandom && selectionMode !== QuizSelectionMode.Random) {
      activeMode = QuizSelectionMode.Random;
      setSelectionMode(QuizSelectionMode.Random);
      const updatedMeta = await indexedDbRepository.updateMeta({
        preferredMode: QuizSelectionMode.Random,
      });
      setMeta(updatedMeta);
    }
    await presentQuestion(
      questions,
      nextCategories,
      difficulty,
      activeMode,
      currentQuestionId
    );
  };

  const handleChangeCategories = async (categories: QuestionCategory[]) => {
    await handleApplyQuizSelection(categories, selectedDifficulty, false);
  };

  const handleChangeDifficulty = async (difficulty: DifficultyLevel | 'ALL') => {
    await handleApplyQuizSelection(selectedCategories, difficulty, false);
  };

  const handleChangeMode = async (mode: QuizSelectionMode) => {
    setSelectionMode(mode);
    const updatedMeta = await indexedDbRepository.updateMeta({preferredMode: mode});
    setMeta(updatedMeta);
    await presentQuestion(
      questions,
      selectedCategories,
      selectedDifficulty,
      mode,
      currentQuestionId
    );
  };

  const handleUpdateDailyGoal = async (dailyGoal: number) => {
    const safeGoal = Math.min(200, Math.max(1, Math.trunc(dailyGoal)));
    const updatedMeta = await indexedDbRepository.updateMeta({dailyGoal: safeGoal});
    setMeta(updatedMeta);
    if (activeProfile) {
      const updatedProfile = await updateProfile(activeProfile.id, {dailyGoal: safeGoal});
      setActiveProfile(updatedProfile);
      setProfiles((prev) => prev.map((p) => (p.id === updatedProfile.id ? updatedProfile : p)));
    }
  };

  const handleStartFilteredQuiz = async (
    categories: QuestionCategory[],
    difficulty: DifficultyLevel | 'ALL'
  ) => {
    const nextCategories = Array.from(new Set(categories));
    setSelectedCategories(nextCategories);
    setSelectedDifficulty(difficulty);
    recentQuestionIdsRef.current = [];
    setActiveView('quiz');
    await presentQuestion(questions, nextCategories, difficulty, selectionMode, currentQuestionId);
  };

  const handlePracticeSingleQuestion = async (q: KnowledgeQuestion) => {
    setSelectedCategories([q.category]);
    setSelectedDifficulty(q.difficulty);
    setActiveView('quiz');
    await presentQuestion(questions, [q.category], q.difficulty, selectionMode, null, q);
  };

  const handleDeleteQuestion = async (questionId: string) => {
    await indexedDbRepository.softDeleteQuestion(questionId);
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    if (currentQuestionId === questionId) {
      await presentQuestion(refreshed, selectedCategories, selectedDifficulty, selectionMode, null);
    }
  };

  const handleDeleteQuestionsBulk = async (questionIds: string[]) => {
    const uniqueIds = Array.from(new Set(questionIds.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;
    for (const id of uniqueIds) {
      await indexedDbRepository.softDeleteQuestion(id);
    }
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    if (currentQuestionId && uniqueIds.includes(currentQuestionId)) {
      await presentQuestion(refreshed, selectedCategories, selectedDifficulty, selectionMode, null);
    }
    return uniqueIds.length;
  };

  const handleAddManualQuestions = async (
    inputs: NewQuestionInput[],
    options?: {skipSimilar?: boolean}
  ) => {
    const res = await indexedDbRepository.addQuestions(inputs, options);
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    return res;
  };

  const handleMergeDuplicates = async (keepId: string, duplicateIds: string[]) => {
    const res = await indexedDbRepository.mergeDuplicateQuestions(keepId, duplicateIds);
    const refreshed = await indexedDbRepository.getActiveQuestions();
    setQuestions(refreshed);
    scheduleAutoNetworkSync(meta.autoNetworkSync);
    if (currentQuestionId && duplicateIds.includes(currentQuestionId)) {
      setCurrentQuestionId(res.kept.id);
    }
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
    if (activeProfileRef.current) {
      const pid = activeProfileRef.current.id;
      const [rStates, cols, bms, notes] = await Promise.all([
        listReviewStatesByProfile(pid),
        listStudyCollectionsByProfile(pid),
        listBookmarksByProfile(pid),
        listQuestionNotesByProfile(pid),
      ]);
      setReviewStates(rStates);
      setStudyCollections(cols);
      setBookmarks(bms);
      setQuestionNotes(notes);
    }
    if (!currentQuestionId && refreshedQuestions.length > 0) {
      await presentQuestion(
        refreshedQuestions,
        selectedCategories,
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
    const [refreshedQuestions, refreshedMeta, refreshedProfiles, refreshedLegacy] =
      await Promise.all([
        indexedDbRepository.getActiveQuestions(),
        indexedDbRepository.getMeta(),
        listProfiles(),
        getLegacyDeviceHistoryStats(),
      ]);
    setQuestions(refreshedQuestions);
    setMeta(refreshedMeta);
    setProfiles(refreshedProfiles);
    setLegacyStats(refreshedLegacy);

    const currentId = activeProfileRef.current?.id ?? loadActiveProfileId();
    const matchedProfile = currentId
      ? refreshedProfiles.find((p) => p.id === currentId) ?? null
      : null;
    if (matchedProfile) {
      const [refreshedHist, refreshedSessions, rStates, cols, bms, notes] = await Promise.all([
        getProfileHistory(matchedProfile.id),
        listExamSessionsByProfile(matchedProfile.id),
        listReviewStatesByProfile(matchedProfile.id),
        listStudyCollectionsByProfile(matchedProfile.id),
        listBookmarksByProfile(matchedProfile.id),
        listQuestionNotesByProfile(matchedProfile.id),
      ]);
      activeProfileRef.current = matchedProfile;
      activeProfileStatsMapRef.current = buildProfileQuestionStatsMap(refreshedHist);
      setActiveProfile(matchedProfile);
      setProfileHistory(refreshedHist);
      setExamSessions(refreshedSessions);
      setReviewStates(rStates);
      setStudyCollections(cols);
      setBookmarks(bms);
      setQuestionNotes(notes);
      saveActiveProfileId(matchedProfile.id);
    } else {
      activeProfileRef.current = null;
      activeProfileStatsMapRef.current = new Map();
      setActiveProfile(null);
      setProfileHistory([]);
      setExamSessions([]);
      setReviewStates([]);
      setStudyCollections([]);
      setBookmarks([]);
      setQuestionNotes([]);
      saveActiveProfileId(null);
    }

    recentQuestionIdsRef.current = [];
    setSelectedCategories([]);
    setSelectedDifficulty('ALL');
    await presentQuestion(
      refreshedQuestions,
      [],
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

  if (!activeProfile) {
    return (
      <MotionConfig reducedMotion="user">
        <ProfileGateView
          profiles={profiles}
          questionCount={questions.length}
          legacyStats={legacyStats}
          theme={theme}
          onChangeTheme={setTheme}
          onLoginProfile={handleLoginProfile}
          onCreateProfile={handleCreateProfile}
        />
      </MotionConfig>
    );
  }

  const isQuizFocusActive = isFocusMode && activeView === 'quiz';
  const hideGlobalChrome = isQuizFocusActive || (isExamRunning && activeView === 'exams');

  return (
    <MotionConfig reducedMotion="user">
      <AppShell
        activeView={activeView}
        hideGlobalChrome={hideGlobalChrome}
        activeProfile={activeProfile}
        questionCount={questions.length}
        schemaVersion={meta.schemaVersion}
        theme={theme}
        banner={autoCurateBanner}
        onDismissBanner={() => setAutoCurateBanner(null)}
        onSelectView={(view) => setActiveView(view)}
        onChangeTheme={setTheme}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
      >
        {activeView === 'dashboard' && (
          <DashboardView
            activeProfile={activeProfile}
            allProfiles={profiles}
            questions={questions}
            profileHistory={profileHistory}
            examSessions={examSessions}
            reviewStates={reviewStates}
            bookmarkCount={bookmarks.filter((b) => !b.deletedAt).length}
            noteCount={questionNotes.filter((n) => !n.deletedAt && n.content.trim().length > 0).length}
            onNavigateQuiz={() => setActiveView('quiz')}
            onNavigateReview={(tab) => {
              setReviewInitialTab(tab ?? 'queue');
              setActiveView('review');
            }}
            onNavigateExams={() => setActiveView('exams')}
            onNavigatePrint={() => {
              setPrintPreset(null);
              setActiveView('print');
            }}
            onUpdateDailyGoal={handleUpdateDailyGoal}
          />
        )}

        {activeView === 'quiz' && (
          <QuizStage
            questions={questions}
            meta={effectiveMeta}
            profileHistory={profileHistory}
            currentQuestion={currentQuestion}
            presentationNonce={presentationNonce}
            selectedCategories={selectedCategories}
            selectedDifficulty={selectedDifficulty}
            selectionMode={selectionMode}
            fallbackNotice={fallbackNotice}
            theme={theme}
            isFocusMode={isQuizFocusActive}
            onToggleFocusMode={toggleFocusMode}
            onExitFocusMode={() => void exitFocusMode()}
            onChangeTheme={setTheme}
            onChangeCategories={handleChangeCategories}
            onChangeDifficulty={handleChangeDifficulty}
            onApplySelection={handleApplyQuizSelection}
            onChangeMode={handleChangeMode}
            onUpdateDailyGoal={handleUpdateDailyGoal}
            onSelectAnswer={handleSelectAnswer}
            onCorrectQuestion={handleCorrectQuestion}
            onNextQuestion={handleNextQuestion}
            onNavigateCurator={() => setActiveView('curate')}
            onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
            bookmarks={bookmarks}
            questionNotes={questionNotes}
            studyCollections={studyCollections}
            onToggleBookmark={handleToggleBookmark}
            onSetBookmarkCollections={handleSetBookmarkCollections}
            onCreateCollection={(name) => handleCreateCollection(name)}
            onSaveNote={handleSaveNote}
            onSaveStudyGuide={handleSaveStudyGuide}
          />
        )}

        {activeView === 'review' && (
          <ReviewAndBookmarksView
            questions={questions}
            reviewStates={reviewStates}
            studyCollections={studyCollections}
            bookmarks={bookmarks}
            questionNotes={questionNotes}
            initialTab={reviewInitialTab}
            onRateReview={handleRateReview}
            onToggleBookmark={handleToggleBookmark}
            onCreateCollection={handleCreateCollection}
            onDeleteCollection={handleDeleteCollection}
            onSaveNote={handleSaveNote}
            onPracticeQuestion={handlePracticeSingleQuestion}
            onStartCollectionQuiz={(questionIds, title) => {
              setCollectionQuizPreset({questionIds, title, nonce: Date.now()});
              setActiveView('exams');
            }}
            onPrintCollection={(questionIds, title) => {
              setPrintPreset({questionIds, title});
              setActiveView('print');
            }}
          />
        )}

        {activeView === 'exams' && (
          <ExamsHubView
            questions={questions}
            activeProfile={activeProfile}
            profileHistory={profileHistory}
            examSessions={examSessions}
            onRecordAnswer={handleSelectAnswer}
            onResetStreak={handleResetStreak}
            onSaveExamSession={handleSaveExamSession}
            onDeleteExamSession={handleDeleteExamSession}
            onPracticeQuestion={handlePracticeSingleQuestion}
            onRunningStateChange={setIsExamRunning}
            presetCollectionQuiz={collectionQuizPreset}
            onConsumePresetCollectionQuiz={() => setCollectionQuizPreset(null)}
          />
        )}

        {activeView === 'print' && (
          <PrintableExamView
            questions={questions}
            profileHistory={profileHistory}
            examSessions={examSessions}
            studyCollections={studyCollections}
            bookmarks={bookmarks}
            initialQuestionIds={printPreset?.questionIds ?? null}
            initialTitle={printPreset?.title}
          />
        )}

        {activeView === 'search' && (
          <SearchAndEditView
            questions={questions}
            sharedSearchIndex={sharedSearchIndex}
            initialQuery={searchSeedQuery}
            onConsumeInitialQuery={() => setSearchSeedQuery('')}
            onCorrectQuestion={handleCorrectQuestion}
            onDeleteQuestion={handleDeleteQuestion}
            onPracticeSingleQuestion={handlePracticeSingleQuestion}
          />
        )}

        {activeView === 'catalog' && (
          <CatalogView
            questions={questions}
            meta={effectiveMeta}
            profileHistory={profileHistory}
            onStartFilteredQuiz={handleStartFilteredQuiz}
            onPracticeSingleQuestion={handlePracticeSingleQuestion}
            onCorrectQuestion={handleCorrectQuestion}
            onDeleteQuestion={handleDeleteQuestion}
            onMergeDuplicates={handleMergeDuplicates}
          />
        )}

        {activeView === 'curate' && (
          <CuratorHub
            meta={effectiveMeta}
            questions={questions}
            totalQuestions={questions.length}
            onCurateFromWeb={runWebCuration}
            onAddManualQuestions={handleAddManualQuestions}
            onToggleAutoCurate={handleToggleAutoCurate}
            onDeleteQuestionsBulk={handleDeleteQuestionsBulk}
            onEditQuestion={(q) => setGlobalEditingQuestion(q)}
            onNavigateBackup={() => setActiveView('backup')}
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
            onListLocalSnapshots={indexedDbRepository.listLocalSnapshots}
            onCreateLocalSnapshot={indexedDbRepository.createLocalSnapshot}
            onDeleteLocalSnapshot={indexedDbRepository.deleteLocalSnapshot}
            onRunNetworkSync={handleRunNetworkSync}
            onToggleAutoSync={handleToggleAutoSync}
          />
        )}

        {activeView === 'profile' && (
          <ProfileView
            profile={activeProfile}
            history={profileHistory}
            questions={questions}
            allProfiles={profiles}
            onUpdateProfile={handleUpdateActiveProfile}
            onClearHistory={handleClearActiveProfileHistory}
            onPruneOrphans={handlePruneOrphans}
            onDeleteProfile={handleDeleteActiveProfile}
            onLogout={handleLogoutProfile}
            onPracticeQuestion={handlePracticeSingleQuestion}
            onNavigateQuiz={() => setActiveView('quiz')}
          />
        )}
      </AppShell>

      {isCommandPaletteOpen && (
        <CommandPaletteModal
          questions={questions}
          sharedSearchIndex={sharedSearchIndex}
          theme={theme}
          activeProfileName={activeProfile.displayName}
          onChangeTheme={setTheme}
          onClose={() => setIsCommandPaletteOpen(false)}
          onNavigateView={(view) => setActiveView(view)}
          onLogout={handleLogoutProfile}
          onStartFilteredQuiz={handleStartFilteredQuiz}
          onPracticeQuestion={handlePracticeSingleQuestion}
          onEditQuestion={(q) => setGlobalEditingQuestion(q)}
          onOpenSearchAndEdit={(q) => {
            setSearchSeedQuery(q ?? '');
            setActiveView('search');
          }}
        />
      )}

      {globalEditingQuestion && (
        <QuestionEditorModal
          question={globalEditingQuestion}
          existingQuestions={questions}
          onClose={() => setGlobalEditingQuestion(null)}
          onSave={async (updated, recalculatePastAnswers) => {
            await handleCorrectQuestion(updated, recalculatePastAnswers);
            setGlobalEditingQuestion(null);
          }}
        />
      )}

      {!hideGlobalChrome && <OfflineIndicator />}
    </MotionConfig>
  );
}
