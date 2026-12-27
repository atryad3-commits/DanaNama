import React, {useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Loader2,
  Lock,
  Moon,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import {motion} from 'motion/react';
import {LegacyDeviceHistoryStats} from '../db/indexedDb';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {BRAND_NAME, BrandLogoMark} from './BrandLogo';
import {
  CreateProfileInput,
  LocalUserProfile,
  PROFILE_AVATAR_COLORS,
} from '../types/knowledge';
import {formatPersianDate, formatPersianNumber} from '../utils/importExport';
import {getProfileInitials} from '../utils/profileSecurity';

interface ProfileGateViewProps {
  profiles: LocalUserProfile[];
  questionCount: number;
  legacyStats: LegacyDeviceHistoryStats;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  onLoginProfile: (profile: LocalUserProfile, pin?: string) => Promise<void>;
  onCreateProfile: (input: CreateProfileInput) => Promise<LocalUserProfile>;
}

const DAILY_GOAL_PRESETS = [10, 20, 30, 50];

export const ProfileGateView: React.FC<ProfileGateViewProps> = ({
  profiles,
  questionCount,
  legacyStats,
  theme,
  onChangeTheme,
  onLoginProfile,
  onCreateProfile,
}) => {
  const [mode, setMode] = useState<'select' | 'create'>(
    profiles.length > 0 ? 'select' : 'create'
  );
  const [selectedLockedId, setSelectedLockedId] = useState<string | null>(null);
  const [loginPin, setLoginPin] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingInId, setLoggingInId] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [avatarColor, setAvatarColor] = useState<string>(PROFILE_AVATAR_COLORS[0]);
  const [dailyGoal, setDailyGoal] = useState<number>(15);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [importLegacy, setImportLegacy] = useState<boolean>(
    profiles.length === 0 && legacyStats.totalAnswered > 0
  );
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const pinInputRef = useRef<HTMLInputElement | null>(null);

  const selectedLockedProfile = useMemo(
    () => profiles.find((p) => p.id === selectedLockedId) ?? null,
    [profiles, selectedLockedId]
  );

  const showLegacyOption = profiles.length === 0 && legacyStats.totalAnswered > 0;

  const handleCardClick = async (profile: LocalUserProfile) => {
    setLoginError(null);
    if (profile.pinHash) {
      setSelectedLockedId(profile.id);
      setLoginPin('');
      window.setTimeout(() => pinInputRef.current?.focus(), 40);
      return;
    }

    setLoggingInId(profile.id);
    try {
      await onLoginProfile(profile);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'ورود به پروفایل انجام نشد.');
    } finally {
      setLoggingInId(null);
    }
  };

  const handleLockedLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLockedProfile) return;
    setLoginError(null);
    if (!loginPin.trim()) {
      setLoginError('لطفاً رمز عبور این پروفایل را وارد کنید.');
      return;
    }
    setLoggingInId(selectedLockedProfile.id);
    try {
      await onLoginProfile(selectedLockedProfile, loginPin);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'رمز عبور نادرست است.');
    } finally {
      setLoggingInId(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (displayName.trim().length < 2) {
      setCreateError('نام نمایشی باید حداقل ۲ حرف باشد.');
      return;
    }

    if (pin.trim().length > 0) {
      if (pin.trim().length < 4) {
        setCreateError('رمز عبور اختیاری باید حداقل ۴ کاراکتر باشد.');
        return;
      }
      if (pin !== confirmPin) {
        setCreateError('رمز عبور و تکرار آن یکسان نیستند.');
        return;
      }
    }

    setIsCreating(true);
    try {
      await onCreateProfile({
        displayName,
        username: username.trim() || undefined,
        avatarColor,
        dailyGoal,
        pin: pin.trim() || undefined,
        importLegacyDeviceHistory: showLegacyOption && importLegacy,
      });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'خطا در ایجاد پروفایل جدید.');
    } finally {
      setIsCreating(false);
    }
  };

  const renderThemeIcon = (id: AppTheme) => {
    if (id === 'dark') return <Moon className="w-3.5 h-3.5" aria-hidden="true" />;
    if (id === 'paper') return <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />;
    return <Sun className="w-3.5 h-3.5" aria-hidden="true" />;
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-150">
      <header className="pt-safe border-b border-[var(--border-hairline)] bg-[var(--header-bg)] backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogoMark className="w-8 h-8 shrink-0" />
            <div className="min-w-0 leading-tight">
              <span className="block font-serif text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
                {BRAND_NAME}
              </span>
              <span className="hidden sm:block text-[10px] font-medium text-[var(--text-muted)] whitespace-nowrap">
                سامانه هوشمند یادگیری و آزمون
              </span>
            </div>
          </div>
          <div
            role="group"
            aria-label="انتخاب تم نمایش"
            className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1"
          >
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeTheme(opt.id)}
                title={`تم ${opt.label}`}
                aria-label={`تم ${opt.label}`}
                aria-pressed={theme === opt.id}
                className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  theme === opt.id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {renderThemeIcon(opt.id)}
                <span className="hidden sm:inline">{opt.shortLabel}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-3 sm:px-6 lg:px-8 py-5 sm:py-12 pb-safe">
        <motion.div
          initial={{opacity: 0, y: 8}}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.2}}
          className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch"
        >
          {/* Editorial welcome & theme preview column (desktop start side) */}
          <section className="lg:col-span-5 flex flex-col justify-between gap-8 py-2 lg:py-4">
            <div className="space-y-4">
              <p className="text-xs font-medium text-[var(--accent-ink)]">
                فضای مطالعه و آزمون اطلاعات عمومی
              </p>
              <h1 className="font-serif text-3xl sm:text-[34px] font-bold leading-snug text-[var(--text-primary)]">
                ورود به پروفایل شخصی
              </h1>
              <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--text-secondary)] max-w-md">
                بانک سوالات بین همه کاربران این دستگاه مشترک است، اما امتیاز، هدف روزانه، کارنامه آزمون‌ها و سابقه پاسخ هر نفر به‌طور کامل جداگانه ثبت می‌شود.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-[var(--border-hairline)]">
                <div>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                    {formatPersianNumber(questionCount)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">پرسش فعال آماده آزمون</p>
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                    {formatPersianNumber(profiles.length)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">پروفایل ثبت‌شده</p>
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                    {formatPersianNumber(7)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">حالت آزمون متنوع</p>
                </div>
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                انتخاب حال‌وهوای مطالعه
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                {THEME_OPTIONS.map((opt) => {
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTheme(opt.id)}
                      aria-pressed={active}
                      className={`rounded-xl border p-3 text-right transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--accent-ink)] bg-[var(--bg-surface)] shadow-[var(--card-shadow)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-sidebar)] hover:bg-[var(--bg-surface)]'
                      }`}
                    >
                      <div className="flex items-center gap-1 mb-2" aria-hidden="true">
                        {opt.swatches.map((hex) => (
                          <span
                            key={hex}
                            className="w-3.5 h-3.5 rounded-full border border-black/10"
                            style={{backgroundColor: hex}}
                          />
                        ))}
                      </div>
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {opt.shortLabel}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] truncate">
                        {opt.label}
                      </p>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                همه پروفایل‌ها و رمزهای هش‌شده به‌صورت محلی روی همین دستگاه ذخیره می‌شوند و برای ورود نیازی به اینترنت یا حساب گوگل نیست.
              </p>
            </div>
          </section>

          {/* Profile selection & creation card */}
          <section className="lg:col-span-7 flex flex-col justify-center">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden shadow-[var(--card-shadow)]">
              {profiles.length > 0 && (
                <div
                  role="tablist"
                  aria-label="حالت ورود"
                  className="grid grid-cols-2 border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'select'}
                    onClick={() => {
                      setMode('select');
                      setCreateError(null);
                    }}
                    className={`flex items-center justify-center gap-2 py-3.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'select'
                        ? 'border-[var(--accent-ink)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>انتخاب پروفایل ({formatPersianNumber(profiles.length)})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'create'}
                    onClick={() => {
                      setMode('create');
                      setLoginError(null);
                      setSelectedLockedId(null);
                    }}
                    className={`flex items-center justify-center gap-2 py-3.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'create'
                        ? 'border-[var(--accent-ink)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>ایجاد پروفایل جدید</span>
                  </button>
                </div>
              )}

              <div className="p-5 sm:p-7">
                {mode === 'select' && profiles.length > 0 ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {profiles.map((profile) => {
                        const isSelected = selectedLockedId === profile.id;
                        const isBusy = loggingInId === profile.id;
                        const accuracy =
                          profile.totalAnswered > 0
                            ? Math.round((profile.totalCorrect / profile.totalAnswered) * 100)
                            : null;
                        return (
                          <button
                            key={profile.id}
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleCardClick(profile)}
                            className={`flex items-center gap-3.5 rounded-xl border p-3.5 text-right transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            <div
                              className="w-11 h-11 rounded-full flex items-center justify-center text-white text-sm font-bold shrink-0 select-none"
                              style={{backgroundColor: profile.avatarColor}}
                              aria-hidden="true"
                            >
                              {getProfileInitials(profile.displayName)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-bold text-[var(--text-primary)] truncate">
                                  {profile.displayName}
                                </span>
                                {profile.pinHash && (
                                  <Lock
                                    className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                                    aria-label="محافظت‌شده با رمز عبور"
                                  />
                                )}
                              </div>
                              <p className="text-xs text-[var(--text-muted)] truncate" dir="ltr">
                                @{profile.username}
                              </p>
                              <p className="mt-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                                {formatPersianNumber(profile.totalAnswered)} پاسخ
                                {accuracy !== null ? ` · دقت ${formatPersianNumber(accuracy)}٪` : ''}
                                {` · ${formatPersianDate(profile.lastActiveAt)}`}
                              </p>
                            </div>
                            <div className="shrink-0 text-[var(--text-muted)]">
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
                              ) : (
                                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {selectedLockedProfile && (
                      <form
                        onSubmit={handleLockedLoginSubmit}
                        className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="profile-gate-pin"
                            className="text-xs font-semibold text-[var(--text-primary)]"
                          >
                            رمز عبور پروفایل «{selectedLockedProfile.displayName}»
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedLockedId(null);
                              setLoginPin('');
                              setLoginError(null);
                            }}
                            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            انصراف
                          </button>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            ref={pinInputRef}
                            id="profile-gate-pin"
                            type="password"
                            value={loginPin}
                            onChange={(e) => setLoginPin(e.target.value)}
                            placeholder="رمز عبور را وارد کنید"
                            autoComplete="off"
                            className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={loggingInId === selectedLockedProfile.id}
                            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-5 py-2 text-sm font-medium text-white transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {loggingInId === selectedLockedProfile.id && (
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            )}
                            <span>ورود</span>
                          </button>
                        </div>
                      </form>
                    )}

                    {loginError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger-ink)]"
                      >
                        {loginError}
                      </p>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleCreateSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="new-profile-name"
                          className="block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          نام نمایشی <span className="text-[var(--danger-ink)]">*</span>
                        </label>
                        <input
                          id="new-profile-name"
                          type="text"
                          required
                          maxLength={48}
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="مثلاً سارا احمدی"
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-ink)] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="new-profile-username"
                          className="block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          نام کاربری کوتاه (اختیاری)
                        </label>
                        <input
                          id="new-profile-username"
                          type="text"
                          maxLength={32}
                          dir="ltr"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="sara"
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-ink)] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          رنگ آواتار
                        </span>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {PROFILE_AVATAR_COLORS.map((color) => {
                            const active = avatarColor === color;
                            return (
                              <button
                                key={color}
                                type="button"
                                onClick={() => setAvatarColor(color)}
                                aria-label={`انتخاب رنگ ${color}`}
                                aria-pressed={active}
                                className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                                  active ? 'ring-2 ring-offset-2 ring-[var(--accent-ink)] ring-offset-[var(--bg-surface)] scale-105' : 'hover:scale-105'
                                }`}
                                style={{backgroundColor: color}}
                              >
                                {active && <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="new-profile-goal"
                          className="block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          هدف روزانه (تعداد سوال)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="new-profile-goal"
                            type="number"
                            min={1}
                            max={200}
                            value={dailyGoal}
                            onChange={(e) => setDailyGoal(Math.min(200, Math.max(1, Number(e.target.value) || 10)))}
                            className="w-24 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                          />
                          <div className="flex items-center gap-1">
                            {DAILY_GOAL_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setDailyGoal(preset)}
                                className={`px-2 py-1.5 rounded-md border text-xs tabular-nums transition-colors cursor-pointer ${
                                  dailyGoal === preset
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
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[var(--border-hairline)]">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="new-profile-pin"
                          className="block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          رمز عبور اختیاری (حداقل ۴ کاراکتر)
                        </label>
                        <input
                          id="new-profile-pin"
                          type="password"
                          maxLength={32}
                          autoComplete="new-password"
                          value={pin}
                          onChange={(e) => setPin(e.target.value)}
                          placeholder="خالی بگذارید برای ورود سریع"
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-ink)] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="new-profile-confirm-pin"
                          className="block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          تکرار رمز عبور
                        </label>
                        <input
                          id="new-profile-confirm-pin"
                          type="password"
                          maxLength={32}
                          autoComplete="new-password"
                          disabled={!pin}
                          value={confirmPin}
                          onChange={(e) => setConfirmPin(e.target.value)}
                          placeholder="تکرار رمز عبور"
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-ink)] focus:outline-none disabled:opacity-50"
                        />
                      </div>
                    </div>

                    {showLegacyOption && (
                      <label className="flex items-start gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={importLegacy}
                          onChange={(e) => setImportLegacy(e.target.checked)}
                          className="mt-0.5 accent-[var(--accent)]"
                        />
                        <span className="text-xs leading-6 text-[var(--text-primary)]">
                          <strong className="font-semibold">انتقال سوابق قبلی این دستگاه به این پروفایل</strong>
                          <span className="block text-[var(--text-secondary)] tabular-nums">
                            {formatPersianNumber(legacyStats.totalAnswered)} پاسخ ثبت‌شده و{' '}
                            {formatPersianNumber(legacyStats.totalScore)} امتیاز قبلی روی این دستگاه پیدا شد.
                          </span>
                        </span>
                      </label>
                    )}

                    {createError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger-ink)]"
                      >
                        {createError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="submit"
                        disabled={isCreating}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-6 py-2.5 text-sm font-medium text-white transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        {isCreating ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <UserPlus className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>ساخت پروفایل و ورود</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </section>
        </motion.div>
      </main>
    </div>
  );
};
