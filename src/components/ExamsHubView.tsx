import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Eraser,
  Flag,
  Heart,
  History,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Target,
  Timer,
  Trash2,
  TrendingUp,
  Trophy,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  AnswerRecord,
  ExamCompletionReason,
  ExamConfig,
  ExamFeedbackMode,
  ExamItemResult,
  ExamModeType,
  ExamSessionRecord,
  ExamTimingMode,
  KnowledgeQuestion,
  LocalUserProfile,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
} from '../types/knowledge';
import {
  calculateNegativeMarkingPenalty,
  DIFFICULTY_LEVELS,
  getDifficultyMeta,
} from '../utils/difficulty';
import {
  buildDefaultExamConfig,
  buildExamQuestionPool,
  computeExamCategoryBreakdown,
  computeExamScoreSummary,
  EXAM_PRESETS,
  filterEligibleExamQuestions,
  formatDurationPersian,
  formatTimerClock,
  getExamPreset,
  pickClosestDifficultyQuestion,
  PreparedExamQuestion,
  prepareExamQuestion,
} from '../utils/examEngine';
import {formatPersianDate, formatPersianNumber} from '../utils/importExport';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {MathRichText, QuestionVisuals} from './QuestionVisuals';

interface ExamsHubViewProps {
  questions: KnowledgeQuestion[];
  activeProfile: LocalUserProfile;
  profileHistory: ProfileAnswerHistoryEntry[];
  examSessions: ExamSessionRecord[];
  onRecordAnswer: (
    questionId: string,
    optionIndex: number,
    options?: {negativeMarking?: boolean}
  ) => Promise<AnswerRecord>;
  onResetStreak?: () => Promise<void>;
  onSaveExamSession: (session: ExamSessionRecord) => Promise<ExamSessionRecord>;
  onDeleteExamSession: (sessionId: string) => Promise<void>;
  onPracticeQuestion: (question: KnowledgeQuestion) => void;
  onRunningStateChange?: (isRunning: boolean) => void;
  presetCollectionQuiz?: {questionIds: string[]; title: string; nonce: number} | null;
  onConsumePresetCollectionQuiz?: () => void;
}

type ExamScreen = 'hub' | 'running' | 'summary';
type ReviewFilter = 'all' | 'wrong' | 'blank' | 'flagged' | 'correct';

const OPTION_LETTERS = ['الف', 'ب', 'ج', 'د'] as const;

const MODE_ICONS: Record<ExamModeType, React.FC<{className?: string}>> = {
  'timed-standard': Clock,
  'speed-blitz': Zap,
  'formal-negative': ShieldAlert,
  survival: Heart,
  'adaptive-ladder': TrendingUp,
  'weakness-review': Target,
  custom: SlidersHorizontal,
};

function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `exam_${crypto.randomUUID()}`;
  }
  return `exam_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getCompletionLabel(reason: ExamCompletionReason): string {
  switch (reason) {
    case 'completed':
      return 'تکمیل‌شده';
    case 'timeout':
      return 'پایان زمان';
    case 'out-of-lives':
      return 'اتمام جان‌ها';
    case 'ended-early':
      return 'ثبت زودهنگام';
  }
}

export const ExamsHubView: React.FC<ExamsHubViewProps> = ({
  questions,
  activeProfile,
  profileHistory,
  examSessions,
  onRecordAnswer,
  onResetStreak,
  onSaveExamSession,
  onDeleteExamSession,
  onPracticeQuestion,
  onRunningStateChange,
  presetCollectionQuiz,
  onConsumePresetCollectionQuiz,
}) => {
  const [screen, setScreen] = useState<ExamScreen>('hub');
  const [selectedMode, setSelectedMode] = useState<ExamModeType>('timed-standard');
  const [config, setConfig] = useState<ExamConfig>(() => buildDefaultExamConfig('timed-standard'));
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Active exam runtime state
  const [runConfig, setRunConfig] = useState<ExamConfig | null>(null);
  const [preparedPool, setPreparedPool] = useState<PreparedExamQuestion[]>([]);
  const [eligibleForAdaptive, setEligibleForAdaptive] = useState<KnowledgeQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answersByIdx, setAnswersByIdx] = useState<Record<number, number>>({});
  const [lockedIndices, setLockedIndices] = useState<Record<number, boolean>>({});
  const [instantPointsByIdx, setInstantPointsByIdx] = useState<Record<number, number>>({});
  const [flaggedIndices, setFlaggedIndices] = useState<Record<number, boolean>>({});
  const [timedOutIndices, setTimedOutIndices] = useState<Record<number, boolean>>({});
  const [timeSpentByIdx, setTimeSpentByIdx] = useState<Record<number, number>>({});
  const [livesLeft, setLivesLeft] = useState(3);
  const [targetDifficultyLevel, setTargetDifficultyLevel] = useState(5);
  const [peakDifficultyLevel, setPeakDifficultyLevel] = useState(0);

  const [totalRemainingSec, setTotalRemainingSec] = useState(600);
  const [questionRemainingSec, setQuestionRemainingSec] = useState(25);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isConfirmingFinish, setIsConfirmingFinish] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [startedAtIso, setStartedAtIso] = useState('');

  // Summary state
  const [activeSummary, setActiveSummary] = useState<ExamSessionRecord | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');

  const finishingRef = useRef(false);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const recordedInstantRef = useRef<Set<number>>(new Set());

  const eligibleCount = useMemo(
    () => filterEligibleExamQuestions(questions, config).length,
    [questions, config]
  );

  const allCategories = useMemo(() => Object.values(QuestionCategory), []);

  useEffect(() => {
    onRunningStateChange?.(screen === 'running');
    return () => {
      onRunningStateChange?.(false);
    };
  }, [screen, onRunningStateChange]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearAutoAdvance(), [clearAutoAdvance]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Embedded frame may block fullscreen; exam layout remains clean.
    }
  };

  const exitFullscreenIfActive = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore
    }
  };

  const handleSelectMode = (mode: ExamModeType) => {
    setSelectedMode(mode);
    setConfig(buildDefaultExamConfig(mode));
    setStartError(null);
    if (mode === 'custom') {
      setShowAdvancedConfig(true);
    }
  };

  const toggleCategory = (cat: QuestionCategory) => {
    setConfig((prev) => {
      const exists = prev.categories.includes(cat);
      return {
        ...prev,
        categories: exists ? prev.categories.filter((c) => c !== cat) : [...prev.categories, cat],
      };
    });
  };

  const startExamWithConfig = useCallback(
    (examCfg: ExamConfig) => {
      clearAutoAdvance();
      const eligible = filterEligibleExamQuestions(questions, examCfg);
      if (eligible.length === 0) {
        setStartError(
          'هیچ سوالی با فیلترهای انتخاب‌شده در بانک موجود نیست. دسته‌بندی یا بازه سطح دشواری را گسترده‌تر کنید.'
        );
        return;
      }

      const pool = buildExamQuestionPool(questions, examCfg, profileHistory);
      if (pool.length === 0) {
        setStartError('امکان ساخت آزمون با این تنظیمات وجود ندارد.');
        return;
      }

      const effectiveCount =
        examCfg.mode === 'adaptive-ladder' && !examCfg.sourceQuestionIds?.length
          ? Math.min(examCfg.questionCount, eligible.length)
          : pool.length;

      const normalizedCfg: ExamConfig = {
        ...examCfg,
        questionCount: effectiveCount,
      };

      const startLevel = getDifficultyMeta(pool[0].question.difficulty).level;
      finishingRef.current = false;
      recordedInstantRef.current = new Set();

      setStartError(null);
      setRunConfig(normalizedCfg);
      setPreparedPool(pool);
      setEligibleForAdaptive(eligible);
      setCurrentIdx(0);
      setAnswersByIdx({});
      setLockedIndices({});
      setInstantPointsByIdx({});
      setFlaggedIndices({});
      setTimedOutIndices({});
      setTimeSpentByIdx({});
      setLivesLeft(normalizedCfg.lives);
      setTargetDifficultyLevel(startLevel);
      setPeakDifficultyLevel(0);
      setTotalRemainingSec(Math.max(30, normalizedCfg.totalDurationSec));
      setQuestionRemainingSec(Math.max(5, normalizedCfg.perQuestionSec));
      setElapsedSec(0);
      setIsPaused(false);
      setIsConfirmingFinish(false);
      setIsFinishing(false);
      setStartedAtIso(new Date().toISOString());
      setActiveSummary(null);
      setReviewFilter('all');
      setScreen('running');
    },
    [clearAutoAdvance, profileHistory, questions]
  );

  const lastPresetNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!presetCollectionQuiz || presetCollectionQuiz.questionIds.length === 0) return;
    if (lastPresetNonceRef.current === presetCollectionQuiz.nonce) return;
    lastPresetNonceRef.current = presetCollectionQuiz.nonce;
    const baseCfg = buildDefaultExamConfig('custom');
    startExamWithConfig({
      ...baseCfg,
      title: `آزمون مجموعه: ${presetCollectionQuiz.title}`,
      questionCount: Math.min(presetCollectionQuiz.questionIds.length, 60),
      categories: [],
      minDifficulty: 1,
      maxDifficulty: 10,
      timingMode: 'untimed',
      feedbackMode: 'instant',
      sourceQuestionIds: presetCollectionQuiz.questionIds,
    });
    onConsumePresetCollectionQuiz?.();
  }, [presetCollectionQuiz, startExamWithConfig, onConsumePresetCollectionQuiz]);

  const finalizeExam = useCallback(
    async (
      reason: ExamCompletionReason,
      overrides?: {
        answers?: Record<number, number>;
        timedOut?: Record<number, boolean>;
        instantPoints?: Record<number, number>;
        livesRem?: number;
        elapsed?: number;
      }
    ) => {
      if (!runConfig || finishingRef.current) return;
      finishingRef.current = true;
      clearAutoAdvance();
      setIsFinishing(true);
      setIsConfirmingFinish(false);
      setIsPaused(false);

      const finalAnswers = overrides?.answers ?? answersByIdx;
      const finalTimedOut = overrides?.timedOut ?? timedOutIndices;
      const finalInstantPoints = overrides?.instantPoints ?? instantPointsByIdx;
      const finalElapsed = overrides?.elapsed ?? elapsedSec;
      const finalLives = overrides?.livesRem ?? livesLeft;

      // Commit answers for end-of-exam mode sequentially so streaks/points/history stay consistent
      const computedPoints: Record<number, number> = {...finalInstantPoints};
      if (runConfig.feedbackMode === 'end') {
        for (let i = 0; i < preparedPool.length; i += 1) {
          const chosenDisplay = finalAnswers[i];
          if (chosenDisplay === undefined || recordedInstantRef.current.has(i)) continue;
          const item = preparedPool[i];
          const originalIdx = item.optionOrder[chosenDisplay] ?? chosenDisplay;
          try {
            const rec = await onRecordAnswer(item.question.id, originalIdx, {
              negativeMarking: runConfig.negativeMarking,
            });
            computedPoints[i] = rec.pointsEarned;
            recordedInstantRef.current.add(i);
          } catch {
            // Keep exam completion resilient if a single write fails
          }
        }
      }

      const effectivePool =
        runConfig.mode === 'survival' && reason === 'out-of-lives'
          ? preparedPool.slice(0, Math.min(preparedPool.length, currentIdx + 1))
          : preparedPool;
      const targetTotal =
        runConfig.mode === 'survival' && reason === 'out-of-lives'
          ? Math.max(1, effectivePool.length)
          : runConfig.questionCount;

      const items: ExamItemResult[] = effectivePool.map((p, idx) => {
        const chosenDisplay = finalAnswers[idx] ?? null;
        const isCorrect = chosenDisplay !== null && chosenDisplay === p.displayCorrectIndex;
        const fallbackPts = isCorrect
          ? getDifficultyMeta(p.question.difficulty).basePoints
          : runConfig.negativeMarking && chosenDisplay !== null
            ? -calculateNegativeMarkingPenalty(p.question.difficulty)
            : 0;
        const pointsEarned =
          chosenDisplay === null
            ? 0
            : computedPoints[idx] !== undefined
              ? computedPoints[idx]
              : fallbackPts;
        return {
          questionId: p.question.id,
          questionCode: p.question.code,
          questionText: p.question.questionText,
          category: p.question.category,
          difficulty: p.question.difficulty,
          options: p.displayOptions,
          correctIndex: p.displayCorrectIndex,
          selectedIndex: chosenDisplay,
          isCorrect,
          isFlagged: Boolean(flaggedIndices[idx]),
          timedOut: Boolean(finalTimedOut[idx]),
          pointsEarned,
          timeSpentSec: timeSpentByIdx[idx] ?? 0,
          explanation: p.question.explanation,
        };
      });

      const score = computeExamScoreSummary(items, targetTotal, runConfig.negativeMarking);

      const session: ExamSessionRecord = {
        id: makeSessionId(),
        profileId: activeProfile.id,
        mode: runConfig.mode,
        title: runConfig.title,
        startedAt: startedAtIso || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        completionReason: reason,
        configSnapshot: {
          questionCount: runConfig.questionCount,
          timingMode: runConfig.timingMode,
          totalDurationSec: runConfig.totalDurationSec,
          perQuestionSec: runConfig.perQuestionSec,
          negativeMarking: runConfig.negativeMarking,
          lives: runConfig.lives,
          feedbackMode: runConfig.feedbackMode,
          minDifficulty: runConfig.minDifficulty,
          maxDifficulty: runConfig.maxDifficulty,
          categories: [...runConfig.categories],
        },
        totalQuestions: targetTotal,
        answeredCount: score.answeredCount,
        correctCount: score.correctCount,
        wrongCount: score.wrongCount,
        blankCount: score.blankCount,
        flaggedCount: score.flaggedCount,
        rawAccuracyPercent: score.rawAccuracyPercent,
        netPercent: score.netPercent,
        totalPointsEarned: score.totalPointsEarned,
        rawPointsEarned: score.rawPointsEarned,
        negativePenaltyPoints: score.negativePenaltyPoints,
        elapsedSec: finalElapsed,
        livesRemaining: runConfig.mode === 'survival' ? finalLives : undefined,
        peakDifficultyLevel:
          runConfig.mode === 'adaptive-ladder' && peakDifficultyLevel > 0
            ? peakDifficultyLevel
            : undefined,
        items,
      };

      try {
        await onSaveExamSession(session);
      } catch {
        // Still show summary even if persistence throws
      }

      await exitFullscreenIfActive();
      setActiveSummary(session);
      setReviewFilter('all');
      setScreen('summary');
      setIsFinishing(false);
    },
    [
      activeProfile.id,
      answersByIdx,
      clearAutoAdvance,
      currentIdx,
      elapsedSec,
      flaggedIndices,
      instantPointsByIdx,
      livesLeft,
      onRecordAnswer,
      onSaveExamSession,
      peakDifficultyLevel,
      preparedPool,
      runConfig,
      startedAtIso,
      timeSpentByIdx,
      timedOutIndices,
    ]
  );

  const advanceToNextOrFinish = useCallback(
    (
      nextLivesOverride?: number,
      nextTargetDiffOverride?: number,
      lastAnsweredIdx?: number
    ) => {
      if (!runConfig || finishingRef.current) return;
      clearAutoAdvance();

      const effectiveLives = nextLivesOverride ?? livesLeft;
      if (runConfig.mode === 'survival' && effectiveLives <= 0) {
        void finalizeExam('out-of-lives', {livesRem: 0});
        return;
      }

      const nextIndex = (lastAnsweredIdx ?? currentIdx) + 1;
      if (nextIndex >= runConfig.questionCount) {
        void finalizeExam('completed', {livesRem: effectiveLives});
        return;
      }

      if (nextIndex < preparedPool.length) {
        setCurrentIdx(nextIndex);
        setQuestionRemainingSec(Math.max(5, runConfig.perQuestionSec));
        return;
      }

      // Adaptive mode generates the next question dynamically
      if (runConfig.mode === 'adaptive-ladder') {
        const usedIds = new Set(preparedPool.map((p) => p.question.id));
        const desired = nextTargetDiffOverride ?? targetDifficultyLevel;
        const nextQ = pickClosestDifficultyQuestion(eligibleForAdaptive, usedIds, desired);
        if (!nextQ) {
          void finalizeExam('completed', {livesRem: effectiveLives});
          return;
        }
        const preparedNext = prepareExamQuestion(nextQ, true);
        setPreparedPool((prev) => [...prev, preparedNext]);
        setCurrentIdx(nextIndex);
        setQuestionRemainingSec(Math.max(5, runConfig.perQuestionSec));
        return;
      }

      void finalizeExam('completed', {livesRem: effectiveLives});
    },
    [
      clearAutoAdvance,
      currentIdx,
      eligibleForAdaptive,
      finalizeExam,
      livesLeft,
      preparedPool,
      runConfig,
      targetDifficultyLevel,
    ]
  );

  const handleQuestionTimeout = useCallback(() => {
    if (!runConfig || finishingRef.current || lockedIndices[currentIdx]) return;
    const nextTimedOut = {...timedOutIndices, [currentIdx]: true};
    setTimedOutIndices(nextTimedOut);
    setLockedIndices((prev) => ({...prev, [currentIdx]: true}));
    void onResetStreak?.();

    if (runConfig.mode === 'survival') {
      const nextLives = Math.max(0, livesLeft - 1);
      setLivesLeft(nextLives);
      if (nextLives <= 0) {
        void finalizeExam('out-of-lives', {timedOut: nextTimedOut, livesRem: 0});
        return;
      }
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        advanceToNextOrFinish(nextLives, targetDifficultyLevel, currentIdx);
      }, 1100);
      return;
    }

    if (runConfig.mode === 'adaptive-ladder') {
      const curLvl = getDifficultyMeta(preparedPool[currentIdx]?.question.difficulty).level;
      const nextLevel = Math.max(runConfig.minDifficulty, curLvl - 1);
      setTargetDifficultyLevel(nextLevel);
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        advanceToNextOrFinish(livesLeft, nextLevel, currentIdx);
      }, 1100);
      return;
    }

    // Standard per-question timeout (e.g. speed-blitz): move forward smoothly
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      advanceToNextOrFinish(livesLeft, targetDifficultyLevel, currentIdx);
    }, 900);
  }, [
    advanceToNextOrFinish,
    currentIdx,
    finalizeExam,
    livesLeft,
    lockedIndices,
    onResetStreak,
    preparedPool,
    runConfig,
    targetDifficultyLevel,
    timedOutIndices,
  ]);

  // Main 1-second exam timer loop
  useEffect(() => {
    if (screen !== 'running' || !runConfig || isPaused || isFinishing) return;

    const curLocked = Boolean(lockedIndices[currentIdx]);
    const intervalId = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
      if (!curLocked) {
        setTimeSpentByIdx((prev) => ({
          ...prev,
          [currentIdx]: (prev[currentIdx] ?? 0) + 1,
        }));
      }

      if (runConfig.timingMode === 'total') {
        setTotalRemainingSec((prev) => {
          if (prev <= 1) {
            window.setTimeout(() => {
              void finalizeExam('timeout');
            }, 0);
            return 0;
          }
          return prev - 1;
        });
      } else if (runConfig.timingMode === 'per-question' && !curLocked) {
        setQuestionRemainingSec((prev) => {
          if (prev <= 1) {
            window.setTimeout(() => {
              handleQuestionTimeout();
            }, 0);
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [
    currentIdx,
    finalizeExam,
    handleQuestionTimeout,
    isFinishing,
    isPaused,
    lockedIndices,
    runConfig,
    screen,
  ]);

  const handleChooseOption = useCallback(
    async (displayOptionIdx: number) => {
      if (!runConfig || isPaused || isFinishing) return;
      const item = preparedPool[currentIdx];
      if (!item) return;

      if (runConfig.feedbackMode === 'end') {
        setAnswersByIdx((prev) => ({...prev, [currentIdx]: displayOptionIdx}));
        return;
      }

      // Instant feedback mode: lock & record right away
      if (lockedIndices[currentIdx]) return;
      setAnswersByIdx((prev) => ({...prev, [currentIdx]: displayOptionIdx}));
      setLockedIndices((prev) => ({...prev, [currentIdx]: true}));

      const isCorrect = displayOptionIdx === item.displayCorrectIndex;
      const originalIdx = item.optionOrder[displayOptionIdx] ?? displayOptionIdx;

      if (!recordedInstantRef.current.has(currentIdx)) {
        recordedInstantRef.current.add(currentIdx);
        try {
          const rec = await onRecordAnswer(item.question.id, originalIdx, {
            negativeMarking: runConfig.negativeMarking,
          });
          setInstantPointsByIdx((prev) => ({...prev, [currentIdx]: rec.pointsEarned}));
        } catch {
          const fallback = isCorrect
            ? getDifficultyMeta(item.question.difficulty).basePoints
            : runConfig.negativeMarking
              ? -calculateNegativeMarkingPenalty(item.question.difficulty)
              : 0;
          setInstantPointsByIdx((prev) => ({...prev, [currentIdx]: fallback}));
        }
      }

      let nextLives = livesLeft;
      if (runConfig.mode === 'survival' && !isCorrect) {
        nextLives = Math.max(0, livesLeft - 1);
        setLivesLeft(nextLives);
      }

      let nextTargetLevel = targetDifficultyLevel;
      if (runConfig.mode === 'adaptive-ladder') {
        const curLvl = getDifficultyMeta(item.question.difficulty).level;
        nextTargetLevel = isCorrect
          ? Math.min(runConfig.maxDifficulty, curLvl + 1)
          : Math.max(runConfig.minDifficulty, curLvl - 1);
        setTargetDifficultyLevel(nextTargetLevel);
        if (isCorrect) {
          setPeakDifficultyLevel((prev) => Math.max(prev, curLvl));
        }
      }

      if (runConfig.mode === 'survival' && nextLives <= 0) {
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          void finalizeExam('out-of-lives', {
            livesRem: 0,
            answers: {...answersByIdx, [currentIdx]: displayOptionIdx},
          });
        }, 1400);
        return;
      }

      if (runConfig.mode === 'speed-blitz') {
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          advanceToNextOrFinish(nextLives, nextTargetLevel, currentIdx);
        }, 1300);
      }
    },
    [
      advanceToNextOrFinish,
      answersByIdx,
      currentIdx,
      finalizeExam,
      isFinishing,
      isPaused,
      livesLeft,
      lockedIndices,
      onRecordAnswer,
      preparedPool,
      runConfig,
      targetDifficultyLevel,
    ]
  );

  const handleClearCurrentAnswer = () => {
    if (!runConfig || runConfig.feedbackMode !== 'end') return;
    setAnswersByIdx((prev) => {
      const copy = {...prev};
      delete copy[currentIdx];
      return copy;
    });
  };

  const handleToggleFlag = () => {
    setFlaggedIndices((prev) => ({...prev, [currentIdx]: !prev[currentIdx]}));
  };

  // Keyboard shortcuts during active exam
  useEffect(() => {
    if (screen !== 'running' || !runConfig || isConfirmingFinish) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'p' && runConfig.timingMode !== 'per-question') {
        e.preventDefault();
        setIsPaused((p) => !p);
        return;
      }
      if (isPaused) return;
      if (e.key >= '1' && e.key <= '4') {
        e.preventDefault();
        void handleChooseOption(Number(e.key) - 1);
      } else if (e.key === 'Enter' && runConfig.feedbackMode === 'instant' && lockedIndices[currentIdx]) {
        e.preventDefault();
        advanceToNextOrFinish(livesLeft, targetDifficultyLevel, currentIdx);
      } else if (e.key === 'ArrowLeft' && runConfig.allowSkipAndReturn && currentIdx < preparedPool.length - 1) {
        e.preventDefault();
        setCurrentIdx((i) => i + 1);
      } else if (e.key === 'ArrowRight' && runConfig.allowSkipAndReturn && currentIdx > 0) {
        e.preventDefault();
        setCurrentIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    advanceToNextOrFinish,
    currentIdx,
    handleChooseOption,
    isConfirmingFinish,
    isPaused,
    livesLeft,
    lockedIndices,
    preparedPool.length,
    runConfig,
    screen,
    targetDifficultyLevel,
  ]);

  const handleRetryWrongQuestions = (session: ExamSessionRecord) => {
    const wrongOrBlankIds = session.items
      .filter((it) => !it.isCorrect)
      .map((it) => it.questionId);
    if (wrongOrBlankIds.length === 0) return;
    const retryCfg: ExamConfig = {
      ...buildDefaultExamConfig('weakness-review'),
      title: `مرور اشتباهات (${session.title})`,
      questionCount: wrongOrBlankIds.length,
      timingMode: 'untimed',
      feedbackMode: 'instant',
      allowSkipAndReturn: true,
      sourceQuestionIds: wrongOrBlankIds,
    };
    startExamWithConfig(retryCfg);
  };

  // ---------------------------------------------------------------------------
  // RENDER: Stage C — Summary & Detailed Review
  // ---------------------------------------------------------------------------
  if (screen === 'summary' && activeSummary) {
    const breakdown = computeExamCategoryBreakdown(activeSummary.items);
    const filteredItems = activeSummary.items.filter((item) => {
      if (reviewFilter === 'wrong') return item.selectedIndex !== null && !item.isCorrect;
      if (reviewFilter === 'blank') return item.selectedIndex === null;
      if (reviewFilter === 'flagged') return item.isFlagged;
      if (reviewFilter === 'correct') return item.isCorrect;
      return true;
    });
    const wrongOrBlankCount = activeSummary.wrongCount + activeSummary.blankCount;
    const headlinePercent = activeSummary.configSnapshot.negativeMarking
      ? activeSummary.netPercent
      : activeSummary.rawAccuracyPercent;
    const avgSec =
      activeSummary.answeredCount > 0
        ? Math.round(activeSummary.elapsedSec / activeSummary.answeredCount)
        : 0;

    return (
      <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-7">
        <div className="pb-5 border-b border-[var(--border-hairline)] flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--text-muted)]">
              {getCompletionLabel(activeSummary.completionReason)}
              <span className="mx-2" aria-hidden="true">·</span>
              {formatPersianDate(activeSummary.completedAt)}
              {activeSummary.configSnapshot.negativeMarking && (
                <>
                  <span className="mx-2" aria-hidden="true">·</span>
                  نمره منفی فعال (۳ غلط = ۱ درست)
                </>
              )}
            </p>
            <h1 className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text-primary)]">
              کارنامه: {activeSummary.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {wrongOrBlankCount > 0 && (
              <button
                type="button"
                onClick={() => handleRetryWrongQuestions(activeSummary)}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Target className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>آزمون مجدد با {formatPersianNumber(wrongOrBlankCount)} سوال غلط یا نزده</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => startExamWithConfig(buildDefaultExamConfig(activeSummary.mode))}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>تکرار این نوع آزمون</span>
            </button>
            <button
              type="button"
              onClick={() => setScreen('hub')}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <span>بازگشت به فهرست آزمون‌ها</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">
              {activeSummary.configSnapshot.negativeMarking ? 'درصد خالص' : 'دقت پاسخ‌دهی'}
            </span>
            <strong
              dir="ltr"
              className={`mt-1.5 inline-block text-2xl font-bold tabular-nums ${
                headlinePercent >= 70
                  ? 'text-[var(--success-ink)]'
                  : headlinePercent >= 40
                    ? 'text-[var(--warning-text)]'
                    : 'text-[var(--danger-ink)]'
              }`}
            >
              {formatPersianNumber(headlinePercent)}%
            </strong>
            {activeSummary.configSnapshot.negativeMarking && (
              <span className="mt-1 block text-[11px] text-[var(--text-muted)] tabular-nums">
                بدون نمره منفی: <span dir="ltr">{formatPersianNumber(activeSummary.rawAccuracyPercent)}%</span>
              </span>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">پاسخ درست</span>
            <strong className="mt-1.5 block text-2xl font-bold text-[var(--success-ink)] tabular-nums">
              {formatPersianNumber(activeSummary.correctCount)}
            </strong>
            <span className="mt-1 block text-[11px] text-[var(--text-muted)] tabular-nums">
              از {formatPersianNumber(activeSummary.totalQuestions)} سوال
            </span>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">پاسخ غلط</span>
            <strong className="mt-1.5 block text-2xl font-bold text-[var(--danger-ink)] tabular-nums">
              {formatPersianNumber(activeSummary.wrongCount)}
            </strong>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">نزده (سفید)</span>
            <strong className="mt-1.5 block text-2xl font-bold text-[var(--text-primary)] tabular-nums">
              {formatPersianNumber(activeSummary.blankCount)}
            </strong>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">زمان کل</span>
            <strong className="mt-1.5 block text-lg font-bold text-[var(--text-primary)] tabular-nums">
              {formatTimerClock(activeSummary.elapsedSec)}
            </strong>
            <span className="mt-1 block text-[11px] text-[var(--text-muted)] tabular-nums">
              میانگین: {formatPersianNumber(avgSec)} ثانیه
            </span>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)]">
            <span className="text-xs text-[var(--text-muted)] block">
              {activeSummary.configSnapshot.negativeMarking
                ? 'امتیاز خالص آزمون'
                : activeSummary.peakDifficultyLevel
                  ? 'اوج سطح / امتیاز'
                  : 'امتیاز ثبت‌شده'}
            </span>
            <strong
              dir="ltr"
              className={`mt-1.5 inline-block text-2xl font-bold tabular-nums ${
                activeSummary.totalPointsEarned < 0
                  ? 'text-[var(--danger-ink)]'
                  : 'text-[var(--accent-ink)]'
              }`}
            >
              {activeSummary.totalPointsEarned > 0
                ? `+${formatPersianNumber(activeSummary.totalPointsEarned)}`
                : formatPersianNumber(activeSummary.totalPointsEarned)}
            </strong>
            {activeSummary.configSnapshot.negativeMarking && (
              <span className="mt-1 block text-[11px] text-[var(--text-muted)] tabular-nums">
                خام: <span dir="ltr">+{formatPersianNumber(activeSummary.rawPointsEarned ?? activeSummary.totalPointsEarned)}</span>
                {' · '}
                جریمه: <span dir="ltr">-{formatPersianNumber(activeSummary.negativePenaltyPoints ?? 0)}</span>
              </span>
            )}
            {!activeSummary.configSnapshot.negativeMarking && activeSummary.peakDifficultyLevel ? (
              <span className="mt-1 block text-[11px] text-[var(--text-muted)] tabular-nums">
                بالاترین سطح حل‌شده: {formatPersianNumber(activeSummary.peakDifficultyLevel)}
              </span>
            ) : null}
          </div>
        </section>

        {/* Category Performance Breakdown */}
        {breakdown.length > 0 && (
          <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4 shadow-[var(--card-shadow)]">
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              عملکرد به تفکیک دسته‌بندی
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
              {breakdown.map((row) => (
                <div key={row.category} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {row.category}
                    </span>
                    <span className="text-[var(--text-secondary)] tabular-nums shrink-0">
                      {formatPersianNumber(row.correct)} / {formatPersianNumber(row.total)} ({formatPersianNumber(row.accuracyPercent)}٪)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className="h-full rounded-full origin-right transition-transform duration-300"
                      style={{
                        transform: `scaleX(${Math.max(0.02, row.accuracyPercent / 100)})`,
                        backgroundColor:
                          row.accuracyPercent >= 70
                            ? 'var(--success-ink)'
                            : row.accuracyPercent >= 40
                              ? 'var(--accent)'
                              : 'var(--danger-ink)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Question-by-Question Review */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              مرور پاسخنامه ({formatPersianNumber(filteredItems.length)} سوال)
            </h2>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-subtle)]">
              {(
                [
                  {id: 'all', label: `همه (${formatPersianNumber(activeSummary.items.length)})`},
                  {id: 'wrong', label: `غلط (${formatPersianNumber(activeSummary.wrongCount)})`},
                  {id: 'blank', label: `نزده (${formatPersianNumber(activeSummary.blankCount)})`},
                  {
                    id: 'flagged',
                    label: `نشانه‌دار (${formatPersianNumber(activeSummary.flaggedCount)})`,
                  },
                  {id: 'correct', label: `درست (${formatPersianNumber(activeSummary.correctCount)})`},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReviewFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    reviewFilter === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--card-shadow)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-secondary)]">
              موردی در این فیلتر وجود ندارد.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item, idx) => {
                const liveQ = questions.find((q) => q.id === item.questionId);
                return (
                  <article
                    key={`${item.questionId}-${idx}`}
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3 shadow-[var(--card-shadow)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <div className="flex flex-wrap items-center gap-2">
                        <QuestionCodeBadge code={item.questionCode} />
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <DifficultyBadge difficulty={item.difficulty} />
                        {item.isFlagged && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[var(--warning-text)] font-medium">
                              <Flag className="w-3 h-3" aria-hidden="true" />
                              نشانه‌گذاری‌شده
                            </span>
                          </>
                        )}
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          item.isCorrect
                            ? 'text-[var(--success-ink)]'
                            : item.selectedIndex === null
                              ? 'text-[var(--text-secondary)]'
                              : 'text-[var(--danger-ink)]'
                        }`}
                      >
                        {item.isCorrect ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            درست (+{formatPersianNumber(item.pointsEarned)})
                          </>
                        ) : item.selectedIndex === null ? (
                          item.timedOut ? (
                            'اتمام زمان'
                          ) : (
                            'نزده (سفید)'
                          )
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              غلط
                              {item.pointsEarned < 0 ? (
                                <>
                                  {' '}
                                  (<span dir="ltr">-{formatPersianNumber(Math.abs(item.pointsEarned))}</span>)
                                </>
                              ) : null}
                            </span>
                          </>
                        )}
                      </span>
                    </div>

                    <div className="text-sm font-medium leading-relaxed text-[var(--text-primary)]">
                      <MathRichText text={item.questionText} />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-[var(--success-soft)] border border-[var(--success-border)] px-3 py-2 text-[var(--success-text)]">
                        <span className="opacity-80">پاسخ صحیح: </span>
                        <strong>
                          <MathRichText text={item.options[item.correctIndex]} />
                        </strong>
                      </div>
                      {item.selectedIndex !== null && !item.isCorrect && (
                        <div className="rounded-lg bg-[var(--danger-soft)] border border-[var(--danger-border)] px-3 py-2 text-[var(--danger-text)]">
                          <span className="opacity-80">پاسخ شما: </span>
                          <strong>
                            <MathRichText text={item.options[item.selectedIndex]} />
                          </strong>
                        </div>
                      )}
                    </div>

                    {item.explanation && (
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)] pt-1 border-t border-[var(--border-hairline)]">
                        <MathRichText text={item.explanation} />
                      </p>
                    )}

                    {liveQ && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onPracticeQuestion(liveQ)}
                          className="text-xs font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
                        >
                          تمرین تکی این سوال
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // RENDER: Stage B — Active Exam Runner
  // ---------------------------------------------------------------------------
  if (screen === 'running' && runConfig && preparedPool.length > 0) {
    const currentItem = preparedPool[currentIdx];
    const selectedDisplay = answersByIdx[currentIdx];
    const isLocked = Boolean(lockedIndices[currentIdx]);
    const isFlagged = Boolean(flaggedIndices[currentIdx]);
    const answeredCount = Object.keys(answersByIdx).length;
    const progressRatio = Math.min(
      1,
      Math.max(0.02, (currentIdx + 1) / Math.max(1, runConfig.questionCount))
    );

    const activeTimerSec =
      runConfig.timingMode === 'total'
        ? totalRemainingSec
        : runConfig.timingMode === 'per-question'
          ? questionRemainingSec
          : elapsedSec;
    const maxTimerSec =
      runConfig.timingMode === 'total'
        ? runConfig.totalDurationSec
        : runConfig.perQuestionSec;
    const isTimerWarning =
      runConfig.timingMode !== 'untimed' &&
      activeTimerSec <= Math.max(10, maxTimerSec * 0.2);
    const isTimerCritical =
      runConfig.timingMode !== 'untimed' &&
      activeTimerSec <= Math.max(5, maxTimerSec * 0.1);

    const blankCountForModal = Math.max(0, runConfig.questionCount - answeredCount);
    const flaggedCountForModal = Object.values(flaggedIndices).filter(Boolean).length;

    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {/* Focused Exam Top Bar */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--header-bg)] backdrop-blur-md">
          <div className="w-full px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              <span className="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                {runConfig.title}
              </span>
              <span className="hidden sm:inline text-xs text-[var(--text-muted)] tabular-nums whitespace-nowrap">
                سوال {formatPersianNumber(currentIdx + 1)} از{' '}
                {formatPersianNumber(runConfig.questionCount)}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {runConfig.mode === 'survival' && (
                <div
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--danger-ink)] tabular-nums whitespace-nowrap"
                  aria-label={`${livesLeft} جان باقی‌مانده`}
                >
                  <Heart className="w-4 h-4 fill-current" aria-hidden="true" />
                  <span>{formatPersianNumber(livesLeft)} جان</span>
                </div>
              )}

              <div
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-mono font-semibold tabular-nums whitespace-nowrap ${
                  isTimerCritical
                    ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                    : isTimerWarning
                      ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                <Timer className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span dir="ltr">{formatTimerClock(activeTimerSec)}</span>
                {isTimerCritical && (
                  <span className="font-sans text-[11px] font-medium hidden md:inline">
                    زمان رو به پایان
                  </span>
                )}
              </div>

              {runConfig.timingMode !== 'per-question' && (
                <button
                  type="button"
                  onClick={() => setIsPaused((p) => !p)}
                  aria-label={isPaused ? 'ادامه آزمون' : 'توقف موقت'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  {isPaused ? (
                    <>
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">ادامه</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">مکث</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
                className="p-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsConfirmingFinish(true)}
                className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
              >
                ثبت نهایی
              </button>
            </div>
          </div>

          <div className="h-1 bg-[var(--bg-subtle)] w-full overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] origin-right transition-transform duration-300"
              style={{transform: `scaleX(${progressRatio})`}}
            />
          </div>
        </header>

        {/* Main Exam Workspace */}
        <div className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Question Stage */}
            <section
              className={`${
                runConfig.allowSkipAndReturn ? 'lg:col-span-9' : 'lg:col-span-10 lg:col-start-2'
              } rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8 shadow-[var(--card-shadow)] space-y-6 relative`}
            >
              {isPaused ? (
                <div className="py-20 text-center space-y-4">
                  <Pause className="w-10 h-10 mx-auto text-[var(--accent-ink)]" aria-hidden="true" />
                  <h2 className="font-serif text-xl font-bold text-[var(--text-primary)]">
                    آزمون موقتاً متوقف شده است
                  </h2>
                  <p className="text-sm text-[var(--text-secondary)]">
                    برای حفظ عدالت آزمون، صورت سوال هنگام مکث پنهان است.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsPaused(false)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                  >
                    <Play className="w-4 h-4" aria-hidden="true" />
                    <span>ادامه آزمون</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Question Metadata Row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                      <QuestionCodeBadge code={currentItem.question.code} />
                      <span>{currentItem.question.category}</span>
                      <span aria-hidden="true">·</span>
                      <DifficultyBadge difficulty={currentItem.question.difficulty} />
                      {runConfig.negativeMarking && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--warning-text)] font-medium">
                            نمره منفی فعال
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {runConfig.feedbackMode === 'end' && selectedDisplay !== undefined && (
                        <button
                          type="button"
                          onClick={handleClearCurrentAnswer}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                        >
                          <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>پاک کردن گزینه</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleToggleFlag}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                          isFlagged
                            ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isFlagged ? 'نشانه‌گذاری شد' : 'نشانه‌گذاری'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Question Text & Media */}
                  <div className="space-y-4">
                    <h2 className="font-serif text-lg sm:text-xl font-bold leading-loose text-[var(--text-primary)]">
                      <MathRichText text={currentItem.question.questionText} />
                    </h2>
                    {currentItem.question.media && (
                      <QuestionVisuals media={currentItem.question.media} />
                    )}
                  </div>

                  {/* 4 Options */}
                  <div className="grid grid-cols-1 gap-3">
                    {currentItem.displayOptions.map((optText, optIdx) => {
                      const isChosen = selectedDisplay === optIdx;
                      const isCorrectOpt = optIdx === currentItem.displayCorrectIndex;
                      const showInstant = runConfig.feedbackMode === 'instant' && isLocked;

                      let stateClass =
                        'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]';
                      if (showInstant) {
                        if (isCorrectOpt) {
                          stateClass =
                            'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]';
                        } else if (isChosen && !isCorrectOpt) {
                          stateClass =
                            'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]';
                        } else {
                          stateClass =
                            'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-muted)] opacity-70';
                        }
                      } else if (isChosen) {
                        stateClass =
                          'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]';
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={showInstant}
                          onClick={() => void handleChooseOption(optIdx)}
                          className={`w-full text-right rounded-xl border px-4 py-3.5 flex items-center gap-3 transition-colors duration-150 ${
                            showInstant ? 'cursor-default' : 'cursor-pointer'
                          } ${stateClass}`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg border flex items-center justify-center text-xs font-bold shrink-0 ${
                              showInstant && isCorrectOpt
                                ? 'border-[var(--success-border)] bg-[var(--success)] text-white'
                                : showInstant && isChosen && !isCorrectOpt
                                  ? 'border-[var(--danger-border)] bg-[var(--danger)] text-white'
                                  : isChosen
                                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {OPTION_LETTERS[optIdx]}
                          </span>
                          <span className="flex-1 text-sm leading-relaxed">
                            <MathRichText text={optText} />
                          </span>
                          {showInstant && isCorrectOpt && (
                            <CheckCircle2
                              className="w-4 h-4 shrink-0 text-[var(--success-ink)]"
                              aria-hidden="true"
                            />
                          )}
                          {showInstant && isChosen && !isCorrectOpt && (
                            <XCircle
                              className="w-4 h-4 shrink-0 text-[var(--danger-ink)]"
                              aria-hidden="true"
                            />
                          )}
                          <span className="hidden sm:inline text-[11px] text-[var(--text-muted)] tabular-nums">
                            {optIdx + 1}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Instant Feedback Banner */}
                  {runConfig.feedbackMode === 'instant' && isLocked && (
                    <div
                      className={`rounded-xl border p-4 space-y-2 text-xs ${
                        timedOutIndices[currentIdx]
                          ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                          : selectedDisplay === currentItem.displayCorrectIndex
                            ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                            : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                      }`}
                    >
                      <p className="font-semibold">
                        {timedOutIndices[currentIdx]
                          ? 'زمان این سوال به پایان رسید (زنجیره پاسخ درست صفر شد).'
                          : selectedDisplay === currentItem.displayCorrectIndex
                            ? instantPointsByIdx[currentIdx] !== undefined
                              ? `پاسخ درست بود (+${formatPersianNumber(instantPointsByIdx[currentIdx])} امتیاز)`
                              : 'پاسخ درست بود (در حال ثبت امتیاز...)'
                            : `پاسخ نادرست بود. گزینه صحیح: ${OPTION_LETTERS[currentItem.displayCorrectIndex]}${
                                runConfig.negativeMarking
                                  ? ` (-${formatPersianNumber(calculateNegativeMarkingPenalty(currentItem.question.difficulty))} امتیاز منفی)`
                                  : ''
                              }`}
                      </p>
                      {currentItem.question.explanation && (
                        <p className="leading-relaxed opacity-95">
                          <MathRichText text={currentItem.question.explanation} />
                        </p>
                      )}
                    </div>
                  )}

                  {/* Footer Controls */}
                  <div className="pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      پاسخ‌داده‌شده: {formatPersianNumber(answeredCount)} از{' '}
                      {formatPersianNumber(runConfig.questionCount)}
                      <span className="hidden md:inline">
                        {' '}
                        · میانبر کلیدهای ۱ تا ۴
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      {runConfig.allowSkipAndReturn && (
                        <button
                          type="button"
                          disabled={currentIdx === 0}
                          onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>قبلی</span>
                        </button>
                      )}

                      {currentIdx < runConfig.questionCount - 1 ? (
                        <button
                          type="button"
                          disabled={runConfig.feedbackMode === 'instant' && !isLocked}
                          onClick={() =>
                            advanceToNextOrFinish(livesLeft, targetDifficultyLevel, currentIdx)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          <span>سوال بعدی</span>
                          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isFinishing}
                          onClick={() => setIsConfirmingFinish(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          <span>پایان و مشاهده کارنامه</span>
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>

            {/* Free Navigation Question Grid */}
            {runConfig.allowSkipAndReturn && (
              <aside className="lg:col-span-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-[var(--card-shadow)]">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">نقشه سوالات</h3>
                  <span className="text-xs text-[var(--text-muted)] tabular-nums">
                    {formatPersianNumber(answeredCount)}/{formatPersianNumber(runConfig.questionCount)}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {preparedPool.map((_, idx) => {
                    const isCurrent = idx === currentIdx;
                    const isAnswered = answersByIdx[idx] !== undefined;
                    const flagged = Boolean(flaggedIndices[idx]);
                    let btnClass =
                      'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]';
                    if (isCurrent) {
                      btnClass =
                        'border-[var(--accent)] bg-[var(--accent)] text-white font-bold';
                    } else if (flagged) {
                      btnClass =
                        'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)] font-semibold';
                    } else if (isAnswered) {
                      btnClass =
                        'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)] font-semibold';
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCurrentIdx(idx)}
                        aria-label={`رفتن به سوال ${idx + 1}`}
                        className={`h-9 rounded-lg border text-xs tabular-nums transition-colors cursor-pointer ${btnClass}`}
                      >
                        {formatPersianNumber(idx + 1)}
                      </button>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5 text-[11px] text-[var(--text-muted)]">
                  <div className="flex items-center justify-between">
                    <span>پاسخ‌داده‌شده</span>
                    <span className="tabular-nums text-[var(--success-ink)] font-semibold">
                      {formatPersianNumber(answeredCount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>نزده (سفید)</span>
                    <span className="tabular-nums font-semibold">
                      {formatPersianNumber(blankCountForModal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>نشانه‌گذاری‌شده</span>
                    <span className="tabular-nums text-[var(--warning-text)] font-semibold">
                      {formatPersianNumber(flaggedCountForModal)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsConfirmingFinish(true)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                >
                  پایان و تصحیح آزمون
                </button>
              </aside>
            )}
          </div>
        </div>

        {/* Finish Confirmation Modal */}
        {isConfirmingFinish && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--surface-overlay)] p-0 sm:p-4 backdrop-blur-[2px]">
            <div className="w-full max-w-md rounded-t-2xl sm:rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 pb-safe space-y-5 shadow-[var(--popover-shadow)]">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="w-5 h-5 text-[var(--warning-text)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1.5">
                  <h3 className="font-serif text-lg font-bold text-[var(--text-primary)]">
                    ثبت نهایی و پایان آزمون؟
                  </h3>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] tabular-nums">
                    شما به {formatPersianNumber(answeredCount)} سوال از{' '}
                    {formatPersianNumber(runConfig.questionCount)} سوال پاسخ داده‌اید
                    {blankCountForModal > 0
                      ? ` (${formatPersianNumber(blankCountForModal)} سوال بدون پاسخ باقی مانده است)`
                      : ''}
                    {flaggedCountForModal > 0
                      ? ` و ${formatPersianNumber(flaggedCountForModal)} سوال نشانه‌گذاری‌شده دارید`
                      : ''}
                    .
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() => setIsConfirmingFinish(false)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  ادامه آزمون
                </button>
                <button
                  type="button"
                  disabled={isFinishing}
                  onClick={() =>
                    void finalizeExam(
                      answeredCount >= runConfig.questionCount ? 'completed' : 'ended-early'
                    )
                  }
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  {isFinishing ? 'در حال ثبت...' : 'تایید و مشاهده کارنامه'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // RENDER: Stage A — Exam Hub, Configurator & History
  // ---------------------------------------------------------------------------
  const activePreset = getExamPreset(selectedMode);
  const totalCompletedExams = examSessions.length;
  const bestExamPercent = examSessions.reduce(
    (max, s) => Math.max(max, s.configSnapshot.negativeMarking ? s.netPercent : s.rawAccuracyPercent),
    0
  );

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-7">
      <div className="pb-5 border-b border-[var(--border-hairline)] flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-serif text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text-primary)]">
            آزمون‌های متنوع و زمان‌دار
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            نوع آزمون دلخواه را انتخاب کنید؛ نتایج هر آزمون اختصاصاً در کارنامه{' '}
            <strong className="font-semibold text-[var(--text-primary)]">
              {activeProfile.displayName}
            </strong>{' '}
            ثبت می‌شود.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs text-[var(--text-muted)] tabular-nums">
          <span>سوالات فعال بانک: {formatPersianNumber(questions.length)}</span>
          <span aria-hidden="true">·</span>
          <span>آزمون‌های انجام‌شده: {formatPersianNumber(totalCompletedExams)}</span>
          {totalCompletedExams > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>بهترین نتیجه: {formatPersianNumber(bestExamPercent)}٪</span>
            </>
          )}
        </div>
      </div>

      {/* Mode Selection Grid (6 core presets + custom) */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {EXAM_PRESETS.map((preset) => {
          const Icon = MODE_ICONS[preset.mode];
          const isSelected = selectedMode === preset.mode;
          return (
            <button
              key={preset.mode}
              type="button"
              onClick={() => handleSelectMode(preset.mode)}
              className={`text-right rounded-xl border p-5 space-y-3 transition-colors cursor-pointer ${
                isSelected
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] shadow-[var(--card-shadow)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] shadow-[var(--card-shadow)]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="w-9 h-9 rounded-lg bg-[var(--bg-subtle)] text-[var(--accent-ink)] flex items-center justify-center shrink-0">
                  <Icon className="w-4.5 h-4.5" aria-hidden="true" />
                </span>
                <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                  {preset.defaults.timingMode === 'total'
                    ? formatDurationPersian(preset.defaults.totalDurationSec)
                    : preset.defaults.timingMode === 'per-question'
                      ? `${formatPersianNumber(preset.defaults.perQuestionSec)} ثانیه هر سوال`
                      : 'بدون محدودیت زمان'}
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="font-serif text-base font-bold text-[var(--text-primary)]">
                  {preset.title}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {preset.summary}
                </p>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-hairline)]">
                {preset.rulesLine}
              </p>
            </button>
          );
        })}
      </section>

      {/* Active Configurator Panel */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8 space-y-6 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div className="space-y-1">
            <h2 className="font-serif text-xl font-bold text-[var(--text-primary)]">
              پیکربندی: {activePreset.title}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] tabular-nums">
              {formatPersianNumber(eligibleCount)} سوال واجد شرایط در بانک فعلی موجود است.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdvancedConfig((s) => !s)}
            className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{showAdvancedConfig ? 'بستن فیلترهای پیشرفته' : 'تنظیمات دسته‌بندی و دشواری'}</span>
          </button>
        </div>

        {/* Core Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div>
            <label
              htmlFor="exam-question-count"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              تعداد سوالات ({formatPersianNumber(config.questionCount)} سوال)
            </label>
            <input
              id="exam-question-count"
              type="range"
              min={3}
              max={Math.max(5, Math.min(50, eligibleCount || 50))}
              value={Math.min(config.questionCount, Math.max(5, Math.min(50, eligibleCount || 50)))}
              onChange={(e) =>
                setConfig((prev) => ({...prev, questionCount: Number(e.target.value)}))
              }
              className="w-full accent-[var(--accent)] cursor-pointer"
            />
            <div className="flex justify-between text-[11px] text-[var(--text-muted)] tabular-nums mt-1">
              <span>۳</span>
              <span>{formatPersianNumber(Math.max(5, Math.min(50, eligibleCount || 50)))}</span>
            </div>
          </div>

          <div>
            <label
              htmlFor="exam-timing-mode"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              نوع زمان‌بندی
            </label>
            <select
              id="exam-timing-mode"
              value={config.timingMode}
              onChange={(e) => {
                const nextTiming = e.target.value as ExamTimingMode;
                setConfig((prev) => ({...prev, timingMode: nextTiming}));
              }}
              className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            >
              <option value="total">زمان کل برای کل آزمون</option>
              <option value="per-question">تایمر مستقل برای هر سوال</option>
              <option value="untimed">بدون محدودیت زمان (تمرینی)</option>
            </select>
          </div>

          {config.timingMode === 'total' && (
            <div>
              <label
                htmlFor="exam-total-minutes"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                مدت کل آزمون (دقیقه)
              </label>
              <input
                id="exam-total-minutes"
                type="number"
                min={1}
                max={180}
                value={Math.max(1, Math.round(config.totalDurationSec / 60))}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    totalDurationSec: Math.min(180, Math.max(1, Number(e.target.value) || 1)) * 60,
                  }))
                }
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm tabular-nums text-[var(--text-primary)]"
              />
            </div>
          )}

          {config.timingMode === 'per-question' && (
            <div>
              <label
                htmlFor="exam-per-q-sec"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                زمان هر سوال (ثانیه)
              </label>
              <input
                id="exam-per-q-sec"
                type="number"
                min={5}
                max={300}
                value={config.perQuestionSec}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    perQuestionSec: Math.min(300, Math.max(5, Number(e.target.value) || 15)),
                  }))
                }
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm tabular-nums text-[var(--text-primary)]"
              />
            </div>
          )}

          {config.mode === 'survival' ? (
            <div>
              <label
                htmlFor="exam-lives"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                تعداد جان‌ها
              </label>
              <select
                id="exam-lives"
                value={config.lives}
                onChange={(e) => setConfig((prev) => ({...prev, lives: Number(e.target.value)}))}
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
              >
                <option value={1}>۱ جان (مرگ ناگهانی)</option>
                <option value={3}>۳ جان (استاندارد)</option>
                <option value={5}>۵ جان (طولانی‌تر)</option>
              </select>
            </div>
          ) : (
            <div>
              <label
                htmlFor="exam-feedback-mode"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                زمان نمایش پاسخ صحیح
              </label>
              <select
                id="exam-feedback-mode"
                value={config.feedbackMode}
                disabled={config.mode === 'adaptive-ladder' || config.mode === 'speed-blitz'}
                onChange={(e) => {
                  const nextFb = e.target.value as ExamFeedbackMode;
                  setConfig((prev) => ({
                    ...prev,
                    feedbackMode: nextFb,
                    allowSkipAndReturn: nextFb === 'end',
                  }));
                }}
                className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] disabled:opacity-60"
              >
                <option value="end">در پایان آزمون (همراه پاسخنامه)</option>
                <option value="instant">فوری پس از هر سوال</option>
              </select>
            </div>
          )}
        </div>

        {/* Toggle switches */}
        <div className="flex flex-wrap items-center gap-6 text-xs text-[var(--text-primary)]">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.negativeMarking}
              onChange={(e) =>
                setConfig((prev) => ({...prev, negativeMarking: e.target.checked}))
              }
              className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer"
            />
            <span>اعمال نمره منفی (۳ پاسخ غلط = حذف ۱ پاسخ درست)</span>
          </label>
          <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={true}
              disabled={true}
              readOnly={true}
              className="h-4 w-4 accent-[var(--accent)] rounded opacity-80"
            />
            <span>جابه‌جایی تصادفی گزینه‌ها (همیشه فعال در هر نمایش)</span>
          </label>
        </div>

        {/* Advanced Category & Difficulty Filters */}
        {showAdvancedConfig && (
          <div className="pt-5 border-t border-[var(--border-hairline)] space-y-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  دسته‌بندی‌ها ({config.categories.length === 0 ? 'همه' : formatPersianNumber(config.categories.length)})
                </span>
                {config.categories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({...prev, categories: []}))}
                    className="text-xs text-[var(--accent-ink)] hover:underline cursor-pointer"
                  >
                    انتخاب همه
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {allCategories.map((cat) => {
                  const selected = config.categories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-md">
              <div>
                <label
                  htmlFor="exam-min-diff"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  حداقل سطح دشواری
                </label>
                <select
                  id="exam-min-diff"
                  value={config.minDifficulty}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setConfig((prev) => ({
                      ...prev,
                      minDifficulty: val,
                      maxDifficulty: Math.max(val, prev.maxDifficulty),
                    }));
                  }}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                >
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.level} value={d.level}>
                      {d.shortLabel} — {d.tierTitle}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="exam-max-diff"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  حداکثر سطح دشواری
                </label>
                <select
                  id="exam-max-diff"
                  value={config.maxDifficulty}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setConfig((prev) => ({
                      ...prev,
                      maxDifficulty: val,
                      minDifficulty: Math.min(val, prev.minDifficulty),
                    }));
                  }}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                >
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.level} value={d.level}>
                      {d.shortLabel} — {d.tierTitle}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {startError && (
          <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger-text)]">
            {startError}
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-[var(--text-muted)] tabular-nums">
            سوال انتخاب‌شده: {formatPersianNumber(Math.min(config.questionCount, eligibleCount))} ·{' '}
            {config.timingMode === 'total'
              ? `زمان کل: ${formatDurationPersian(config.totalDurationSec)}`
              : config.timingMode === 'per-question'
                ? `${formatPersianNumber(config.perQuestionSec)} ثانیه برای هر سوال`
                : 'بدون زمان'}
            {config.negativeMarking ? ' · نمره منفی فعال' : ''}
          </div>
          <button
            type="button"
            disabled={eligibleCount === 0}
            onClick={() => startExamWithConfig(config)}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            <span>شروع آزمون</span>
          </button>
        </div>
      </section>

      {/* Past Exam Sessions History */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
          <History className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
          <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
            کارنامه آزمون‌های قبلی شما
          </h2>
        </div>

        {examSessions.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Trophy className="w-8 h-8 mx-auto text-[var(--text-muted)] opacity-60" aria-hidden="true" />
            <p className="text-sm text-[var(--text-secondary)]">
              هنوز آزمونی برای این پروفایل ثبت نشده است.
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              اولین آزمون خود را از بالا انتخاب و شروع کنید تا کارنامه‌های شما اینجا ذخیره شوند.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile stacked cards for exam history */}
            <div className="md:hidden divide-y divide-[var(--border-hairline)]">
              {examSessions.map((session) => {
                const pct = session.configSnapshot.negativeMarking
                  ? session.netPercent
                  : session.rawAccuracyPercent;
                return (
                  <article key={session.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {session.title}
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {getCompletionLabel(session.completionReason)}
                          {session.configSnapshot.negativeMarking ? ' · نمره منفی' : ''}
                          {' · '}
                          {formatPersianDate(session.completedAt)}
                        </p>
                      </div>
                      <span
                        dir="ltr"
                        className={`tabular-nums text-base font-bold shrink-0 ${
                          pct >= 70
                            ? 'text-[var(--success-ink)]'
                            : pct >= 40
                              ? 'text-[var(--warning-text)]'
                              : 'text-[var(--danger-ink)]'
                        }`}
                      >
                        {formatPersianNumber(pct)}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
                      <span>
                        درست {formatPersianNumber(session.correctCount)} · غلط{' '}
                        {formatPersianNumber(session.wrongCount)} · نزده{' '}
                        {formatPersianNumber(session.blankCount)}
                      </span>
                      <span>{formatTimerClock(session.elapsedSec)}</span>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSummary(session);
                          setReviewFilter('all');
                          setScreen('summary');
                        }}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <span>مشاهده کارنامه</span>
                        <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      {confirmDeleteId === session.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteExamSession(session.id);
                              setConfirmDeleteId(null);
                            }}
                            className="min-h-[42px] rounded-lg bg-[var(--danger)] px-3 py-2 text-xs font-medium text-white cursor-pointer"
                          >
                            حذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--text-secondary)] cursor-pointer"
                          >
                            لغو
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(session.id)}
                          aria-label="حذف کارنامه آزمون"
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-[var(--danger-border)] text-[var(--danger-text)] hover:bg-[var(--danger-soft)] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2.5 px-3 font-medium">عنوان آزمون</th>
                  <th className="py-2.5 px-3 font-medium">تاریخ</th>
                  <th className="py-2.5 px-3 font-medium">نتیجه</th>
                  <th className="py-2.5 px-3 font-medium">درست / غلط / نزده</th>
                  <th className="py-2.5 px-3 font-medium">مدت زمان</th>
                  <th className="py-2.5 px-3 font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {examSessions.map((session) => {
                  const pct = session.configSnapshot.negativeMarking
                    ? session.netPercent
                    : session.rawAccuracyPercent;
                  return (
                    <tr key={session.id} className="hover:bg-[var(--bg-subtle)]/50">
                      <td className="py-3 px-3">
                        <div className="font-medium text-[var(--text-primary)]">
                          {session.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {getCompletionLabel(session.completionReason)}
                          {session.configSnapshot.negativeMarking ? ' · نمره منفی' : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                        {formatPersianDate(session.completedAt)}
                      </td>
                      <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                        <span
                          dir="ltr"
                          className={`inline-block font-bold ${
                            pct >= 70
                              ? 'text-[var(--success-ink)]'
                              : pct >= 40
                                ? 'text-[var(--warning-text)]'
                                : 'text-[var(--danger-ink)]'
                          }`}
                        >
                          {formatPersianNumber(pct)}%
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                        {formatPersianNumber(session.correctCount)} /{' '}
                        {formatPersianNumber(session.wrongCount)} /{' '}
                        {formatPersianNumber(session.blankCount)}
                      </td>
                      <td className="py-3 px-3 text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                        {formatTimerClock(session.elapsedSec)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSummary(session);
                              setReviewFilter('all');
                              setScreen('summary');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            <span>مشاهده</span>
                            <ChevronLeft className="w-3 h-3" aria-hidden="true" />
                          </button>

                          {confirmDeleteId === session.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  void onDeleteExamSession(session.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded-md bg-[var(--danger)] px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                              >
                                حذف
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[11px] text-[var(--text-secondary)] cursor-pointer"
                              >
                                لغو
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(session.id)}
                              aria-label="حذف کارنامه آزمون"
                              className="p-1.5 rounded-md border border-[var(--danger-border)] text-[var(--danger-text)] hover:bg-[var(--danger-soft)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
    </div>
  );
};
