import React, {useMemo, useState} from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Play,
  Search,
  Target,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import {
  KnowledgeQuestion,
  LocalUserProfile,
  PROFILE_AVATAR_COLORS,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  UpdateProfileInput,
} from '../types/knowledge';
import {formatPersianDate, formatPersianNumber} from '../utils/importExport';
import {getProfileInitials} from '../utils/profileSecurity';
import {normalizeQuestionCode} from '../utils/questionCode';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionCodeBadge} from './QuestionCodeBadge';

interface ProfileViewProps {
  profile: LocalUserProfile;
  allProfiles?: LocalUserProfile[];
  history: ProfileAnswerHistoryEntry[];
  questions: KnowledgeQuestion[];
  onUpdateProfile: (patch: UpdateProfileInput) => Promise<void>;
  onClearHistory: (currentPin?: string) => Promise<void>;
  onPruneOrphans?: () => Promise<number>;
  onDeleteProfile: (currentPin?: string) => Promise<void>;
  onLogout: () => void;
  onPracticeQuestion: (question: KnowledgeQuestion) => void;
  onNavigateQuiz: () => void;
}

type StatusFilter = 'all' | 'correct' | 'wrong';
const PAGE_SIZE = 25;
const DAILY_GOAL_PRESETS = [10, 20, 30, 50];

function toLocalDayKey(isoOrDate: string | Date): string {
  const dt = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(dt.getTime())) return '';
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  allProfiles,
  history,
  questions,
  onUpdateProfile,
  onClearHistory,
  onPruneOrphans,
  onDeleteProfile,
  onLogout,
  onPracticeQuestion,
  onNavigateQuiz,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState(profile.displayName);
  const [editUsername, setEditUsername] = useState(profile.username);
  const [editAvatarColor, setEditAvatarColor] = useState(profile.avatarColor);
  const [editDailyGoal, setEditDailyGoal] = useState(profile.dailyGoal);
  const [pinMode, setPinMode] = useState<'keep' | 'set' | 'remove'>('keep');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<QuestionCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [confirmAction, setConfirmAction] = useState<'clear' | 'delete' | null>(null);
  const [dangerPin, setDangerPin] = useState('');
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [pruneBusy, setPruneBusy] = useState(false);

  const questionById = useMemo(() => {
    const map = new Map<string, KnowledgeQuestion>();
    for (const q of questions) {
      map.set(q.id, q);
    }
    return map;
  }, [questions]);

  const orphanCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < history.length; i += 1) {
      if (!questionById.has(history[i].questionId)) count += 1;
    }
    return count;
  }, [history, questionById]);

  const rankedProfiles = useMemo(() => {
    if (!allProfiles || allProfiles.length <= 1) return [];
    return [...allProfiles].sort((a, b) => b.totalScore - a.totalScore);
  }, [allProfiles]);

  // Single O(N) pass for today's count and category breakdown
  const stats = useMemo(() => {
    const todayKey = toLocalDayKey(new Date());
    let todayAnswered = 0;
    let todayCorrect = 0;
    const catMap = new Map<string, {total: number; correct: number}>();

    for (let i = 0; i < history.length; i += 1) {
      const entry = history[i];
      if (toLocalDayKey(entry.answeredAt) === todayKey) {
        todayAnswered += 1;
        if (entry.isCorrect) todayCorrect += 1;
      }
      const existing = catMap.get(entry.category) ?? {total: 0, correct: 0};
      existing.total += 1;
      if (entry.isCorrect) existing.correct += 1;
      catMap.set(entry.category, existing);
    }

    const categories = Array.from(catMap.entries())
      .map(([category, data]) => ({
        category,
        total: data.total,
        correct: data.correct,
        accuracy: data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const accuracy =
      profile.totalAnswered > 0
        ? Math.round((profile.totalCorrect / profile.totalAnswered) * 100)
        : 0;
    const goalPercent = Math.min(100, Math.round((todayAnswered / Math.max(1, profile.dailyGoal)) * 100));

    return {
      todayAnswered,
      todayCorrect,
      accuracy,
      goalPercent,
      categories,
    };
  }, [history, profile.dailyGoal, profile.totalAnswered, profile.totalCorrect]);

  const filteredHistory = useMemo(() => {
    const qRaw = searchQuery.trim().toLowerCase();
    const qCode = normalizeQuestionCode(searchQuery);

    return history.filter((entry) => {
      if (statusFilter === 'correct' && !entry.isCorrect) return false;
      if (statusFilter === 'wrong' && entry.isCorrect) return false;
      if (categoryFilter !== 'ALL' && entry.category !== categoryFilter) return false;
      if (qRaw) {
        const matchesCode =
          (qCode && entry.questionCode.toUpperCase() === qCode) ||
          entry.questionCode.toLowerCase().includes(qRaw);
        const matchesText =
          entry.questionText.toLowerCase().includes(qRaw) ||
          entry.selectedOptionText.toLowerCase().includes(qRaw) ||
          entry.correctOptionText.toLowerCase().includes(qRaw);
        if (!matchesCode && !matchesText) return false;
      }
      return true;
    });
  }, [history, statusFilter, categoryFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredHistory.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredHistory.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openEdit = () => {
    setEditDisplayName(profile.displayName);
    setEditUsername(profile.username);
    setEditAvatarColor(profile.avatarColor);
    setEditDailyGoal(profile.dailyGoal);
    setPinMode('keep');
    setCurrentPin('');
    setNewPin('');
    setConfirmNewPin('');
    setSaveError(null);
    setSaveNotice(null);
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveNotice(null);

    if (pinMode === 'set') {
      if (newPin.trim().length < 4) {
        setSaveError('رمز عبور جدید باید حداقل ۴ کاراکتر باشد.');
        return;
      }
      if (newPin !== confirmNewPin) {
        setSaveError('رمز عبور جدید و تکرار آن یکسان نیستند.');
        return;
      }
    }

    const patch: UpdateProfileInput = {
      displayName: editDisplayName,
      username: editUsername,
      avatarColor: editAvatarColor,
      dailyGoal: editDailyGoal,
    };

    if (pinMode === 'set') {
      patch.currentPin = currentPin;
      patch.newPin = newPin;
    } else if (pinMode === 'remove') {
      patch.currentPin = currentPin;
      patch.newPin = null;
    }

    setSaveBusy(true);
    try {
      await onUpdateProfile(patch);
      setIsEditing(false);
      setSaveNotice('تغییرات پروفایل با موفقیت ذخیره شد.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات پروفایل.');
    } finally {
      setSaveBusy(false);
    }
  };

  const handleConfirmDanger = async () => {
    if (!confirmAction) return;
    setDangerError(null);
    setDangerBusy(true);
    try {
      if (confirmAction === 'clear') {
        await onClearHistory(profile.pinHash ? dangerPin : undefined);
        setConfirmAction(null);
        setDangerPin('');
        setPage(1);
        setSaveNotice('سابقه پاسخ‌های شخصی شما با موفقیت پاک‌سازی شد.');
      } else {
        await onDeleteProfile(profile.pinHash ? dangerPin : undefined);
      }
    } catch (err) {
      setDangerError(err instanceof Error ? err.message : 'عملیات انجام نشد.');
    } finally {
      setDangerBusy(false);
    }
  };

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
      {/* Profile Header Card */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--card-shadow)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center text-white text-lg font-bold shrink-0 select-none"
              style={{backgroundColor: profile.avatarColor}}
              aria-hidden="true"
            >
              {getProfileInitials(profile.displayName)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)] truncate">
                  {profile.displayName}
                </h1>
                {profile.pinHash && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
                    title="محافظت‌شده با رمز عبور"
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>رمزدار</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span dir="ltr">@{profile.username}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">عضویت: {formatPersianDate(profile.createdAt)}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">آخرین حضور: {formatPersianDate(profile.lastActiveAt)}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={isEditing ? () => setIsEditing(false) : openEdit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              {isEditing ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>بستن ویرایش</span>
                </>
              ) : (
                <>
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ویرایش پروفایل</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تغییر کاربر / خروج</span>
            </button>
          </div>
        </div>

        {saveNotice && (
          <p className="mt-4 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2 text-xs text-[var(--success-ink)]">
            {saveNotice}
          </p>
        )}

        {isEditing && (
          <form
            onSubmit={handleSaveEdit}
            className="mt-5 pt-5 border-t border-[var(--border-hairline)] space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-profile-name"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  نام نمایشی
                </label>
                <input
                  id="edit-profile-name"
                  type="text"
                  required
                  maxLength={48}
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-profile-username"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  نام کاربری
                </label>
                <input
                  id="edit-profile-username"
                  type="text"
                  required
                  maxLength={32}
                  dir="ltr"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="edit-profile-goal"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  هدف روزانه (سوال در روز)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="edit-profile-goal"
                    type="number"
                    min={1}
                    max={200}
                    value={editDailyGoal}
                    onChange={(e) =>
                      setEditDailyGoal(Math.min(200, Math.max(1, Number(e.target.value) || 10)))
                    }
                    className="w-24 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                  />
                  {DAILY_GOAL_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setEditDailyGoal(preset)}
                      className={`px-2.5 py-1.5 rounded-md border text-xs tabular-nums transition-colors cursor-pointer ${
                        editDailyGoal === preset
                          ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)] font-semibold'
                          : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {formatPersianNumber(preset)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--text-primary)]">
                رنگ آواتار
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {PROFILE_AVATAR_COLORS.map((color) => {
                  const active = editAvatarColor === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setEditAvatarColor(color)}
                      aria-label={`انتخاب رنگ ${color}`}
                      aria-pressed={active}
                      className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                        active
                          ? 'ring-2 ring-offset-2 ring-[var(--accent-ink)] ring-offset-[var(--bg-surface)] scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{backgroundColor: color}}
                    >
                      {active && <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)] ml-2">
                  رمز عبور پروفایل:
                </span>
                <button
                  type="button"
                  onClick={() => setPinMode('keep')}
                  className={`px-3 py-1 rounded-md border text-xs cursor-pointer ${
                    pinMode === 'keep'
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  بدون تغییر
                </button>
                <button
                  type="button"
                  onClick={() => setPinMode('set')}
                  className={`px-3 py-1 rounded-md border text-xs cursor-pointer ${
                    pinMode === 'set'
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  {profile.pinHash ? 'تغییر رمز' : 'تعیین رمز'}
                </button>
                {profile.pinHash && (
                  <button
                    type="button"
                    onClick={() => setPinMode('remove')}
                    className={`px-3 py-1 rounded-md border text-xs cursor-pointer ${
                      pinMode === 'remove'
                        ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-ink)] font-medium'
                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                    }`}
                  >
                    برداشتن رمز
                  </button>
                )}
              </div>

              {pinMode !== 'keep' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {profile.pinHash && (
                    <input
                      type="password"
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                      placeholder="رمز عبور فعلی"
                      autoComplete="current-password"
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                    />
                  )}
                  {pinMode === 'set' && (
                    <>
                      <input
                        type="password"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        placeholder="رمز عبور جدید (حداقل ۴ کاراکتر)"
                        autoComplete="new-password"
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                      />
                      <input
                        type="password"
                        value={confirmNewPin}
                        onChange={(e) => setConfirmNewPin(e.target.value)}
                        placeholder="تکرار رمز عبور جدید"
                        autoComplete="new-password"
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                      />
                    </>
                  )}
                </div>
              )}
            </div>

            {saveError && (
              <p
                role="alert"
                className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2 text-xs text-[var(--danger-ink)]"
              >
                {saveError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="rounded-lg border border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={saveBusy}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-5 py-2 text-xs font-medium text-white transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saveBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>ذخیره تغییرات</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4 Equal KPI Cards */}
      <section aria-label="آمار عملکرد" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>امتیاز کل</span>
            <Trophy className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatPersianNumber(profile.totalScore)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
            از {formatPersianNumber(profile.totalAnswered)} پاسخ ثبت‌شده
          </p>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>دقت پاسخ‌دهی</span>
            <CheckCircle2 className="w-4 h-4 text-[var(--success-ink)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatPersianNumber(stats.accuracy)}٪
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
            {formatPersianNumber(profile.totalCorrect)} درست ·{' '}
            {formatPersianNumber(Math.max(0, profile.totalAnswered - profile.totalCorrect))} نادرست
          </p>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>زنجیره پاسخ درست</span>
            <Flame className="w-4 h-4 text-[var(--warning-text)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatPersianNumber(profile.currentStreak)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
            بهترین رکورد: {formatPersianNumber(profile.bestStreak)}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>هدف روزانه امروز</span>
            <Target className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatPersianNumber(stats.todayAnswered)}
            <span className="text-sm font-normal text-[var(--text-muted)]">
              {' '}
              / {formatPersianNumber(profile.dailyGoal)}
            </span>
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
              style={{width: `${stats.goalPercent}%`}}
            />
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
            {formatPersianNumber(stats.goalPercent)}٪ تکمیل شده ({formatPersianNumber(stats.todayCorrect)} درست امروز)
          </p>
        </div>
      </section>

      {/* Category Breakdown */}
      {stats.categories.length > 0 && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--text-primary)] mb-4">
            عملکرد موضوعی در دسته‌بندی‌ها
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5">
            {stats.categories.map((cat) => (
              <div key={cat.category} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--text-primary)] truncate">
                    {cat.category}
                  </span>
                  <span className="text-[var(--text-secondary)] tabular-nums shrink-0">
                    {formatPersianNumber(cat.correct)}/{formatPersianNumber(cat.total)} ·{' '}
                    {formatPersianNumber(cat.accuracy)}٪
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{width: `${cat.accuracy}%`}}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Paginated Filterable Answer History Table */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[var(--border-hairline)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              سابقه پاسخ‌ها ({formatPersianNumber(filteredHistory.length)} مورد)
            </h2>
            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
              {(
                [
                  {id: 'all', label: 'همه'},
                  {id: 'correct', label: 'درست'},
                  {id: 'wrong', label: 'نادرست'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.id);
                    setPage(1);
                  }}
                  className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="جستجو بر اساس کد سوال (DN-0012)، متن سوال یا گزینه..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] pr-9 pl-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-ink)] focus:outline-none"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as QuestionCategory | 'ALL');
                setPage(1);
              }}
              aria-label="فیلتر دسته‌بندی"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
            >
              <option value="ALL">همه دسته‌بندی‌ها</option>
              {Object.values(QuestionCategory).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              هنوز هیچ پاسخی برای این پروفایل ثبت نشده است.
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              اولین آزمون خود را شروع کنید تا امتیاز و سابقه دقیق شما اینجا نمایش داده شود.
            </p>
            <button
              type="button"
              onClick={onNavigateQuiz}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-4 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>شروع آزمون تصادفی</span>
            </button>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            موردی مطابق فیلترهای انتخاب‌شده پیدا نشد.
          </div>
        ) : (
          <>
            {/* Mobile stacked cards for answer history */}
            <div className="md:hidden divide-y divide-[var(--border-hairline)]">
              {pageItems.map((row) => {
                const liveQuestion = questionById.get(row.questionId);
                return (
                  <article key={row.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        {row.questionCode && (
                          <QuestionCodeBadge code={row.questionCode} compact={true} />
                        )}
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {row.category}
                        </span>
                        <DifficultyBadge
                          difficulty={row.difficulty}
                          showPoints={false}
                          showTierTitle={false}
                          compact={true}
                        />
                      </div>
                      <span
                        dir="ltr"
                        className={`tabular-nums font-bold shrink-0 ${
                          row.pointsEarned > 0
                            ? 'text-[var(--success-ink)]'
                            : row.pointsEarned < 0
                              ? 'text-[var(--danger-ink)]'
                              : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {row.pointsEarned > 0
                          ? `+${formatPersianNumber(row.pointsEarned)}`
                          : formatPersianNumber(row.pointsEarned)}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--text-primary)] leading-6">
                      {row.questionText}
                    </p>
                    <div className="grid grid-cols-1 gap-1 text-[11px] bg-[var(--bg-subtle)] rounded-lg p-2.5">
                      <div className="flex items-start gap-1.5">
                        <span className="text-[var(--text-muted)] shrink-0">پاسخ شما:</span>
                        <span
                          className={`inline-flex items-start gap-1 font-medium ${
                            row.isCorrect
                              ? 'text-[var(--success-ink)]'
                              : 'text-[var(--danger-ink)]'
                          }`}
                        >
                          {row.isCorrect ? (
                            <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>{row.selectedOptionText || `گزینه ${formatPersianNumber(row.selectedIndex + 1)}`}</span>
                        </span>
                      </div>
                      {!row.isCorrect && (
                        <div className="flex items-start gap-1.5 text-[var(--text-secondary)]">
                          <span className="text-[var(--text-muted)] shrink-0">پاسخ صحیح:</span>
                          <span>{row.correctOptionText || `گزینه ${formatPersianNumber(row.correctIndex + 1)}`}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatPersianDate(row.answeredAt)}
                      </span>
                      {liveQuestion ? (
                        <button
                          type="button"
                          onClick={() => onPracticeQuestion(liveQuestion)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>آزمون مجدد</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">حذف‌شده</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">کد و سوال</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">پاسخ شما</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">پاسخ صحیح</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">امتیاز</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">تاریخ</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap text-left">اقدام</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {pageItems.map((row) => {
                    const liveQuestion = questionById.get(row.questionId);
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-[var(--bg-subtle)] transition-colors align-top"
                      >
                        <td className="py-3 px-3 min-w-[230px] max-w-sm">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {row.questionCode && (
                              <QuestionCodeBadge code={row.questionCode} compact={true} />
                            )}
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {row.category}
                            </span>
                            <DifficultyBadge
                              difficulty={row.difficulty}
                              showPoints={false}
                              showTierTitle={false}
                              compact={true}
                            />
                          </div>
                          <p className="text-[var(--text-primary)] leading-5 line-clamp-2">
                            {row.questionText}
                          </p>
                        </td>
                        <td className="py-3 px-3 min-w-[140px]">
                          <span
                            className={`inline-flex items-start gap-1.5 font-medium ${
                              row.isCorrect
                                ? 'text-[var(--success-ink)]'
                                : 'text-[var(--danger-ink)]'
                            }`}
                          >
                            {row.isCorrect ? (
                              <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{row.selectedOptionText || `گزینه ${formatPersianNumber(row.selectedIndex + 1)}`}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 min-w-[140px] text-[var(--text-secondary)]">
                          {row.correctOptionText || `گزینه ${formatPersianNumber(row.correctIndex + 1)}`}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap tabular-nums font-semibold">
                          <span
                            dir="ltr"
                            className={`inline-block ${
                              row.pointsEarned > 0
                                ? 'text-[var(--success-ink)]'
                                : row.pointsEarned < 0
                                  ? 'text-[var(--danger-ink)]'
                                  : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {row.pointsEarned > 0
                              ? `+${formatPersianNumber(row.pointsEarned)}`
                              : formatPersianNumber(row.pointsEarned)}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap tabular-nums text-[var(--text-muted)]">
                          {formatPersianDate(row.answeredAt)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-left">
                          {liveQuestion ? (
                            <button
                              type="button"
                              onClick={() => onPracticeQuestion(liveQuestion)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
                            >
                              <Play className="w-3 h-3" aria-hidden="true" />
                              <span>آزمون مجدد</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">حذف‌شده</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                <span className="tabular-nums">
                  صفحه {formatPersianNumber(safePage)} از {formatPersianNumber(totalPages)}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 disabled:opacity-40 hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>قبلی</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 disabled:opacity-40 hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <span>بعدی</span>
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Local Multi-Profile Comparison (Summary only — no PINs or private history) */}
      {rankedProfiles.length > 1 && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-[var(--border-hairline)]">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              مقایسه پروفایل‌های این دستگاه
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              فقط خلاصه امتیاز و دقت کاربران نمایش داده می‌شود و جزئیات پاسخ‌ها کاملاً خصوصی باقی می‌ماند.
            </p>
          </div>
          {/* Mobile stacked cards for profile leaderboard */}
          <div className="md:hidden divide-y divide-[var(--border-hairline)]">
            {rankedProfiles.map((p, idx) => {
              const isMe = p.id === profile.id;
              const acc =
                p.totalAnswered > 0 ? Math.round((p.totalCorrect / p.totalAnswered) * 100) : 0;
              return (
                <div
                  key={p.id}
                  className={`p-4 flex items-center justify-between gap-3 ${
                    isMe ? 'bg-[var(--accent-soft)]/50' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-5 text-xs font-bold tabular-nums text-[var(--text-muted)] shrink-0">
                      {formatPersianNumber(idx + 1)}
                    </span>
                    <span
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                      style={{backgroundColor: p.avatarColor}}
                      aria-hidden="true"
                    >
                      {getProfileInitials(p.displayName)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {p.displayName}
                        {isMe && (
                          <span className="mr-1 text-[11px] font-normal text-[var(--accent-ink)]">
                            (شما)
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatPersianNumber(p.totalAnswered)} پاسخ · دقت {formatPersianNumber(acc)}٪ · زنجیره {formatPersianNumber(p.bestStreak)}
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-bold tabular-nums text-[var(--text-primary)] shrink-0">
                    {formatPersianNumber(p.totalScore)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                  <th className="py-2.5 px-4 font-semibold">رتبه</th>
                  <th className="py-2.5 px-4 font-semibold">کاربر</th>
                  <th className="py-2.5 px-4 font-semibold">امتیاز کل</th>
                  <th className="py-2.5 px-4 font-semibold">پاسخ‌ها</th>
                  <th className="py-2.5 px-4 font-semibold">دقت</th>
                  <th className="py-2.5 px-4 font-semibold">بهترین زنجیره</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {rankedProfiles.map((p, idx) => {
                  const isMe = p.id === profile.id;
                  const acc =
                    p.totalAnswered > 0 ? Math.round((p.totalCorrect / p.totalAnswered) * 100) : 0;
                  return (
                    <tr
                      key={p.id}
                      className={isMe ? 'bg-[var(--accent-soft)]/50' : 'hover:bg-[var(--bg-subtle)]/60'}
                    >
                      <td className="py-2.5 px-4 tabular-nums font-bold text-[var(--text-secondary)]">
                        {formatPersianNumber(idx + 1)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                            style={{backgroundColor: p.avatarColor}}
                            aria-hidden="true"
                          >
                            {getProfileInitials(p.displayName)}
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">
                            {p.displayName}
                            {isMe && (
                              <span className="mr-1.5 text-[11px] font-normal text-[var(--accent-ink)]">
                                (شما)
                              </span>
                            )}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 tabular-nums font-bold text-[var(--text-primary)]">
                        {formatPersianNumber(p.totalScore)}
                      </td>
                      <td className="py-2.5 px-4 tabular-nums text-[var(--text-secondary)]">
                        {formatPersianNumber(p.totalAnswered)}
                      </td>
                      <td className="py-2.5 px-4 tabular-nums text-[var(--text-secondary)]">
                        {formatPersianNumber(acc)}٪
                      </td>
                      <td className="py-2.5 px-4 tabular-nums text-[var(--text-secondary)]">
                        {formatPersianNumber(p.bestStreak)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Orphaned History Cleanup Hint */}
      {orphanCount > 0 && onPruneOrphans && (
        <section className="rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[var(--warning-text)]">
            {formatPersianNumber(orphanCount)} رکورد در سابقه شما مربوط به سوالاتی است که حذف یا جایگزین شده‌اند.
          </p>
          <button
            type="button"
            disabled={pruneBusy}
            onClick={async () => {
              setPruneBusy(true);
              try {
                const removed = await onPruneOrphans();
                setSaveNotice(
                  `${formatPersianNumber(removed)} رکورد مربوط به سوالات حذف‌شده پاک‌سازی و آمار دوباره محاسبه شد.`
                );
              } finally {
                setPruneBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--warning-border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 shrink-0 cursor-pointer"
          >
            {pruneBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>پاک‌سازی رکوردهای حذف‌شده</span>
          </button>
        </section>
      )}

      {/* Safe Inline 2-Step Management */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">مدیریت ایمن پروفایل</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              پاک‌سازی سابقه یا حذف این پروفایل هیچ تغییری در بانک مشترک سوالات یا پروفایل سایر افراد ایجاد نمی‌کند.
            </p>
          </div>
          {!confirmAction && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmAction('clear');
                  setDangerPin('');
                  setDangerError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--danger-border)] hover:text-[var(--danger-ink)] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>پاک‌سازی سابقه شخصی</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAction('delete');
                  setDangerPin('');
                  setDangerError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger-ink)] hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>حذف این پروفایل</span>
              </button>
            </div>
          )}
        </div>

        {confirmAction && (
          <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 space-y-3">
            <p className="text-xs font-semibold text-[var(--danger-ink)]">
              {confirmAction === 'clear'
                ? 'آیا مطمئن هستید که می‌خواهید تمام امتیازها، زنجیره و جدول سابقه پاسخ‌های این پروفایل را صفر کنید؟'
                : `آیا مطمئن هستید که می‌خواهید پروفایل «${profile.displayName}» و تمام سوابقش را به‌طور کامل حذف کنید؟`}
            </p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              {profile.pinHash && (
                <input
                  type="password"
                  value={dangerPin}
                  onChange={(e) => setDangerPin(e.target.value)}
                  placeholder="برای تأیید، رمز عبور را وارد کنید"
                  autoComplete="current-password"
                  className="flex-1 rounded-lg border border-[var(--danger-border)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none"
                />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => void handleConfirmDanger()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--danger)] hover:opacity-90 px-4 py-2 text-xs font-medium text-white disabled:opacity-60 cursor-pointer"
                >
                  {dangerBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  <span>{confirmAction === 'clear' ? 'تأیید پاک‌سازی' : 'تأیید حذف پروفایل'}</span>
                </button>
                <button
                  type="button"
                  disabled={dangerBusy}
                  onClick={() => {
                    setConfirmAction(null);
                    setDangerPin('');
                    setDangerError(null);
                  }}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            </div>
            {dangerError && (
              <p role="alert" className="text-xs text-[var(--danger-ink)]">
                {dangerError}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
