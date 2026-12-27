import React, {useMemo} from 'react';
import {
  Award,
  Bookmark,
  CheckCircle2,
  Compass,
  Flame,
  NotebookPen,
  Printer,
  RotateCcw,
  Target,
  Timer,
  Trophy,
} from 'lucide-react';
import {
  ExamSessionRecord,
  KnowledgeQuestion,
  LocalUserProfile,
  ProfileAnswerHistoryEntry,
  ReviewStateRecord,
} from '../types/knowledge';
import {
  buildActivityHeatmap,
  buildCategoryMasteryList,
  buildProfileLeaderboard,
  computeProfileAchievements,
  computeWeeklyChallenge,
  countConsecutiveStudyDays,
} from '../utils/achievements';
import {formatPersianNumber} from '../utils/importExport';
import {getProfileInitials} from '../utils/profileSecurity';
import {summarizeReviewStates} from '../utils/spacedRepetition';
import {PageHeader} from './PageHeader';

interface DashboardViewProps {
  activeProfile: LocalUserProfile;
  allProfiles: LocalUserProfile[];
  questions: KnowledgeQuestion[];
  profileHistory: ProfileAnswerHistoryEntry[];
  examSessions: ExamSessionRecord[];
  reviewStates: ReviewStateRecord[];
  bookmarkCount: number;
  noteCount: number;
  onNavigateQuiz: () => void;
  onNavigateReview: (tab?: 'queue' | 'flashcard' | 'bookmarks' | 'notes') => void;
  onNavigateExams: () => void;
  onNavigatePrint: () => void;
  onUpdateDailyGoal: (dailyGoal: number) => Promise<void>;
}

const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[var(--bg-subtle)] border-[var(--border-hairline)]/60',
  1: 'bg-[var(--accent)]/25 border-[var(--accent)]/25',
  2: 'bg-[var(--accent)]/50 border-[var(--accent)]/40',
  3: 'bg-[var(--accent)]/75 border-[var(--accent)]/60',
  4: 'bg-[var(--accent)] border-[var(--accent)]',
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  activeProfile,
  allProfiles,
  questions,
  profileHistory,
  examSessions,
  reviewStates,
  bookmarkCount,
  noteCount,
  onNavigateQuiz,
  onNavigateReview,
  onNavigateExams,
  onNavigatePrint,
  onUpdateDailyGoal,
}) => {
  const todayKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }, []);

  const todayAnswered = useMemo(() => {
    let count = 0;
    for (const h of profileHistory) {
      const d = new Date(h.answeredAt);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      if (key === todayKey) count += 1;
    }
    return count;
  }, [profileHistory, todayKey]);

  const dailyGoal = Math.max(1, activeProfile.dailyGoal || 10);
  const dailyGoalPercent = Math.min(100, Math.round((todayAnswered / dailyGoal) * 100));

  const activeQuestionIds = useMemo(
    () => new Set(questions.filter((q) => !q.deletedAt).map((q) => q.id)),
    [questions]
  );
  const reviewSummary = useMemo(
    () => summarizeReviewStates(reviewStates, activeQuestionIds),
    [reviewStates, activeQuestionIds]
  );
  const studyStreakDays = useMemo(
    () => countConsecutiveStudyDays(profileHistory),
    [profileHistory]
  );
  const heatmap = useMemo(() => buildActivityHeatmap(profileHistory, 90), [profileHistory]);
  const challenge = useMemo(
    () => computeWeeklyChallenge(profileHistory, examSessions),
    [profileHistory, examSessions]
  );
  const achievements = useMemo(
    () =>
      computeProfileAchievements({
        profile: activeProfile,
        history: profileHistory,
        examSessions,
        reviewStates,
        bookmarkCount,
        noteCount,
      }),
    [activeProfile, profileHistory, examSessions, reviewStates, bookmarkCount, noteCount]
  );
  const mastery = useMemo(
    () => buildCategoryMasteryList(questions, profileHistory).slice(0, 8),
    [questions, profileHistory]
  );
  const leaderboard = useMemo(
    () => buildProfileLeaderboard(allProfiles, activeProfile.id),
    [allProfiles, activeProfile.id]
  );

  const accuracy =
    activeProfile.totalAnswered > 0
      ? Math.round((activeProfile.totalCorrect / activeProfile.totalAnswered) * 100)
      : 0;
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - dailyGoalPercent / 100);

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
      <PageHeader
        title={`سلام، ${activeProfile.displayName}`}
        description="خلاصه هدف روزانه، مرورهای سررسیدشده، چالش هفته و روند تسلط در دسته‌بندی‌ها."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onNavigateQuiz}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>شروع تمرین</span>
            </button>
            <button
              type="button"
              onClick={onNavigatePrint}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              <span>برگه آزمون چاپی</span>
            </button>
          </div>
        }
      />

      {/* Top Row: Daily Goal Ring + Due Leitner + Weekly Challenge */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        {/* Daily Goal Ring */}
        <section className="md:col-span-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-[var(--card-shadow)] flex flex-col xs:flex-row sm:flex-row items-center sm:items-center gap-4 sm:gap-5 text-center sm:text-right">
          <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
            <svg className="w-24 h-24 -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke="var(--bg-subtle)"
                strokeWidth="8"
              />
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke={dailyGoalPercent >= 100 ? 'var(--success)' : 'var(--accent)'}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringDashOffset}
                className="transition-[stroke-dashoffset] duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
              <span className="text-lg font-bold text-[var(--text-primary)]">
                {formatPersianNumber(dailyGoalPercent)}٪
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">هدف امروز</span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Target className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>تلاش امروز</span>
              </span>
              <select
                aria-label="تغییر هدف روزانه"
                value={dailyGoal}
                onChange={(e) => void onUpdateDailyGoal(Number(e.target.value))}
                className="h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-secondary)] cursor-pointer"
              >
                <option value={5}>هدف ۵</option>
                <option value={10}>هدف ۱۰</option>
                <option value={15}>هدف ۱۵</option>
                <option value={25}>هدف ۲۵</option>
                <option value={40}>هدف ۴۰</option>
              </select>
            </div>
            <p className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
              {formatPersianNumber(todayAnswered)}{' '}
              <span className="text-xs font-normal text-[var(--text-muted)]">
                از {formatPersianNumber(dailyGoal)} سوال
              </span>
            </p>
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              دقت کل {formatPersianNumber(accuracy)}٪ ·{' '}
              {formatPersianNumber(activeProfile.totalScore)} امتیاز ·{' '}
              {formatPersianNumber(studyStreakDays)} روز پیاپی
            </p>
          </div>
        </section>

        {/* Due Leitner Card */}
        <section className="md:col-span-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
              <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              <span>مرور سررسیدشده</span>
            </span>
            <p className="text-3xl font-bold tabular-nums text-[var(--accent-ink)]">
              {formatPersianNumber(reviewSummary.dueCount)}
            </p>
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              از {formatPersianNumber(reviewSummary.totalTracked)} کارت فعال ({formatPersianNumber(reviewSummary.masteredCount)} تثبیت‌شده)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateReview('queue')}
              className="flex-1 min-h-[44px] rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
            >
              شروع مرور
            </button>
            <button
              type="button"
              onClick={() => onNavigateReview('flashcard')}
              className="min-h-[44px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              فلش‌کارت
            </button>
          </div>
        </section>

        {/* Weekly Challenge Card */}
        <section className="md:col-span-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Flame className="w-3.5 h-3.5 text-[var(--warning-text)]" aria-hidden="true" />
                <span>{challenge.title}</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {formatPersianNumber(challenge.daysLeft)} روز باقی‌مانده
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">{challenge.description}</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-semibold text-[var(--text-primary)]">
                {formatPersianNumber(challenge.current)} / {formatPersianNumber(challenge.target)}{' '}
                {challenge.unit}
              </span>
              <span className="text-[var(--text-muted)]">
                {challenge.completed ? 'تکمیل شد' : `${formatPersianNumber(challenge.progressPercent)}٪`}
              </span>
            </div>
            <div className="h-2 rounded-md bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className={`h-full rounded-md transition-all ${
                  challenge.completed ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'
                }`}
                style={{width: `${challenge.progressPercent}%`}}
              />
            </div>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {challenge.weekLabel} · دقت هفته {formatPersianNumber(challenge.weeklyAccuracy)}٪
            </p>
          </div>
        </section>
      </div>

      {/* Quick Shortcuts Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigateReview('bookmarks')}
          className="flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-right hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <Bookmark className="w-4 h-4 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--text-primary)]">نشانک‌ها</p>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatPersianNumber(bookmarkCount)} سوال
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigateReview('notes')}
          className="flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-right hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <NotebookPen className="w-4 h-4 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--text-primary)]">دفترچه یادداشت</p>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatPersianNumber(noteCount)} یادداشت
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={onNavigateExams}
          className="flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-right hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <Timer className="w-4 h-4 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--text-primary)]">آزمون‌های متنوع</p>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatPersianNumber(examSessions.length)} کارنامه
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={onNavigatePrint}
          className="flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-right hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <Printer className="w-4 h-4 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--text-primary)]">چاپ برگه آزمون</p>
            <p className="text-[11px] text-[var(--text-muted)]">A4 با کلید پاسخ</p>
          </div>
        </button>
      </div>

      {/* 90-Day Activity Heatmap */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              تقویم فعالیت ۹۰ روز گذشته
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              شدت رنگ هر خانه نشان‌دهنده تعداد پاسخ‌های ثبت‌شده در آن روز است.
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <span>کم</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className={`w-3 h-3 rounded-[3px] border ${HEATMAP_LEVEL_CLASSES[lvl]}`}
                aria-hidden="true"
              />
            ))}
            <span>زیاد</span>
          </div>
        </div>
        <div className="overflow-x-auto pb-1">
          <div className="grid grid-flow-col grid-rows-6 gap-1.5 w-max">
            {heatmap.map((cell) => (
              <div
                key={cell.dateKey}
                title={`${cell.label}: ${formatPersianNumber(cell.count)} پاسخ (${formatPersianNumber(cell.correctCount)} درست)`}
                className={`w-3.5 h-3.5 rounded-[3px] border transition-colors ${HEATMAP_LEVEL_CLASSES[cell.level]}`}
              />
            ))}
          </div>
        </div>
      </section>

      {/* Mastery & Leaderboard Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-4">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">
            تسلط در دسته‌بندی‌های فعال
          </h2>
          {mastery.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">هنوز آماری ثبت نشده است.</p>
          ) : (
            <div className="space-y-3">
              {mastery.map((item) => (
                <div key={item.category} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {item.category}
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums shrink-0">
                      دقت {formatPersianNumber(item.accuracyPercent)}٪ · پوشش{' '}
                      {formatPersianNumber(item.coveragePercent)}٪
                    </span>
                  </div>
                  <div className="h-2 rounded-md bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className="h-full rounded-md bg-[var(--accent)]"
                      style={{width: `${item.answeredCount > 0 ? item.accuracyPercent : 0}%`}}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--text-primary)]">
              <Trophy className="w-4 h-4 text-[var(--warning-text)]" aria-hidden="true" />
              <span>جدول رقابت پروفایل‌ها</span>
            </h2>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatPersianNumber(leaderboard.length)} کاربر
            </span>
          </div>
          <div className="divide-y divide-[var(--border-hairline)]">
            {leaderboard.slice(0, 8).map((entry, idx) => (
              <div
                key={entry.profileId}
                className={`flex items-center justify-between gap-3 py-2.5 px-2 rounded-lg ${
                  entry.isCurrent ? 'bg-[var(--accent-soft)]' : ''
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-5 text-xs font-bold tabular-nums text-[var(--text-muted)] shrink-0">
                    {formatPersianNumber(idx + 1)}
                  </span>
                  <span
                    className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                    style={{backgroundColor: entry.avatarColor}}
                    aria-hidden="true"
                  >
                    {getProfileInitials(entry.displayName)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {entry.displayName}
                      {entry.isCurrent ? ' (شما)' : ''}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      دقت {formatPersianNumber(entry.accuracyPercent)}٪ · بهترین زنجیره{' '}
                      {formatPersianNumber(entry.bestStreak)}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold tabular-nums text-[var(--accent-ink)] shrink-0">
                  {formatPersianNumber(entry.totalScore)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Achievements Grid */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--text-primary)]">
            <Award className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>دستاوردهای مطالعاتی</span>
          </h2>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            {formatPersianNumber(unlockedCount)} از {formatPersianNumber(achievements.length)} باز شده
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {achievements.map((badge) => (
            <div
              key={badge.id}
              className={`rounded-xl border p-4 space-y-2 ${
                badge.unlocked
                  ? 'border-[var(--success-border)] bg-[var(--success-soft)]/50'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[var(--text-primary)]">{badge.title}</p>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    {badge.description}
                  </p>
                </div>
                {badge.unlocked && (
                  <CheckCircle2
                    className="w-4 h-4 text-[var(--success-ink)] shrink-0"
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="space-y-1">
                <div className="h-1.5 rounded bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className={`h-full rounded ${
                      badge.unlocked ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'
                    }`}
                    style={{width: `${badge.progressPercent}%`}}
                  />
                </div>
                <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                  {formatPersianNumber(Math.min(badge.current, badge.target))} /{' '}
                  {formatPersianNumber(badge.target)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
