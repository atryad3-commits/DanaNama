import React, {useEffect, useState} from 'react';
import {
  BookOpen,
  CloudUpload,
  Compass,
  FolderKanban,
  Home,
  LayoutGrid,
  Menu,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Timer,
  User,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {LocalUserProfile} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';
import {getProfileInitials} from '../utils/profileSecurity';
import {BRAND_NAME, BRAND_SUBTITLE, BrandLogoMark} from './BrandLogo';
import {PWAInstallButton} from './PWAInstallControls';

export type ShellAppView =
  | 'dashboard'
  | 'quiz'
  | 'review'
  | 'exams'
  | 'search'
  | 'catalog'
  | 'print'
  | 'curate'
  | 'backup'
  | 'profile';

interface NavItemDef {
  id: ShellAppView;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{className?: string}>;
  group: 'practice' | 'library';
  subtitle: string;
}

const NAV_ITEMS: NavItemDef[] = [
  {
    id: 'dashboard',
    label: 'پیشخوان امروز',
    mobileLabel: 'پیشخوان',
    icon: Home,
    group: 'practice',
    subtitle: 'هدف روزانه، مرورهای سررسیدشده و پیشرفت',
  },
  {
    id: 'quiz',
    label: 'آزمون تصادفی',
    mobileLabel: 'تمرین',
    icon: Compass,
    group: 'practice',
    subtitle: 'تمرین تعاملی و یادگیری پیوسته',
  },
  {
    id: 'review',
    label: 'مرور و نشانک‌ها',
    mobileLabel: 'مرور',
    icon: RotateCcw,
    group: 'practice',
    subtitle: 'لایتنر، فلش‌کارت، مجموعه‌ها و یادداشت',
  },
  {
    id: 'exams',
    label: 'آزمون‌های متنوع',
    mobileLabel: 'آزمون‌ها',
    icon: Timer,
    group: 'practice',
    subtitle: 'آزمون زمان‌دار، نمره منفی و بقا',
  },
  {
    id: 'catalog',
    label: 'دسته‌بندی‌ها',
    mobileLabel: 'دسته‌ها',
    icon: LayoutGrid,
    group: 'library',
    subtitle: 'مرور موضوعی و تحلیل سطوح دشواری',
  },
  {
    id: 'search',
    label: 'جستجو و ویرایش',
    mobileLabel: 'جستجو',
    icon: Search,
    group: 'library',
    subtitle: 'یافتن سریع، اصلاح و مدیریت سوالات',
  },
  {
    id: 'print',
    label: 'برگه چاپی',
    mobileLabel: 'چاپ',
    icon: Printer,
    group: 'library',
    subtitle: 'ساخت برگه آزمون A4 با کلید پاسخنامه',
  },
  {
    id: 'curate',
    label: 'ارتقای بانک',
    mobileLabel: 'ارتقا',
    icon: Sparkles,
    group: 'library',
    subtitle: 'گردآوری هوشمند و افزودن دستی پرسش',
  },
  {
    id: 'backup',
    label: 'شبکه و پشتیبان',
    mobileLabel: 'پشتیبان',
    icon: CloudUpload,
    group: 'library',
    subtitle: 'همگام‌سازی شبکه، نسخه پشتیبان و ظاهر',
  },
];

const VIEW_TITLES: Record<ShellAppView, {title: string; subtitle: string}> = {
  dashboard: {title: 'پیشخوان امروز', subtitle: 'هدف روزانه، مرورهای سررسیدشده و پیشرفت'},
  quiz: {title: 'آزمون تصادفی', subtitle: 'تمرین تعاملی و یادگیری پیوسته'},
  review: {title: 'مرور و نشانک‌ها', subtitle: 'لایتنر، فلش‌کارت، مجموعه‌ها و یادداشت'},
  exams: {title: 'آزمون‌های متنوع', subtitle: 'آزمون زمان‌دار، نمره منفی و بقا'},
  catalog: {title: 'دسته‌بندی‌ها', subtitle: 'مرور موضوعی و تحلیل سطوح دشواری'},
  search: {title: 'جستجو و ویرایش', subtitle: 'یافتن سریع، اصلاح و مدیریت سوالات'},
  print: {title: 'برگه آزمون چاپی', subtitle: 'ساخت برگه آزمون A4 با کلید پاسخنامه'},
  curate: {title: 'ارتقای بانک', subtitle: 'گردآوری هوشمند و افزودن دستی پرسش'},
  backup: {title: 'شبکه و پشتیبان', subtitle: 'همگام‌سازی شبکه، نسخه پشتیبان و ظاهر'},
  profile: {title: 'پروفایل و سابقه شخصی', subtitle: 'آمار پیشرفت، هدف روزانه و کارنامه پاسخ‌ها'},
};

const SIDEBAR_STORAGE_KEY = 'dananama_sidebar_collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function renderThemeIcon(id: AppTheme, className = 'w-3.5 h-3.5') {
  if (id === 'dark') return <Moon className={className} aria-hidden="true" />;
  if (id === 'paper') return <BookOpen className={className} aria-hidden="true" />;
  return <Sun className={className} aria-hidden="true" />;
}

interface AppShellProps {
  activeView: ShellAppView;
  hideGlobalChrome: boolean;
  activeProfile: LocalUserProfile;
  questionCount: number;
  schemaVersion: number;
  theme: AppTheme;
  banner?: string | null;
  onDismissBanner?: () => void;
  onSelectView: (view: ShellAppView) => void;
  onChangeTheme: (theme: AppTheme) => void;
  onOpenCommandPalette: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeView,
  hideGlobalChrome,
  activeProfile,
  questionCount,
  schemaVersion,
  theme,
  banner,
  onDismissBanner,
  onSelectView,
  onChangeTheme,
  onOpenCommandPalette,
  children,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => readSidebarCollapsed());
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, isCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [isCollapsed]);

  const handleNavigate = (view: ShellAppView) => {
    setIsMobileMenuOpen(false);
    onSelectView(view);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  if (hideGlobalChrome) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <main className="flex-1 flex flex-col w-full min-h-[100dvh] pt-safe pb-safe">{children}</main>
      </div>
    );
  }

  const practiceItems = NAV_ITEMS.filter((item) => item.group === 'practice');
  const libraryItems = NAV_ITEMS.filter((item) => item.group === 'library');
  const mobilePrimaryItems = NAV_ITEMS.slice(0, 4);
  const mobileSecondaryItems = NAV_ITEMS.slice(4);
  const currentMeta = VIEW_TITLES[activeView];

  const isSecondaryActive =
    activeView === 'catalog' ||
    activeView === 'search' ||
    activeView === 'print' ||
    activeView === 'curate' ||
    activeView === 'backup' ||
    activeView === 'profile';

  return (
    <div className="min-h-[100dvh] flex bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-150 overflow-x-clip">
      {/* Desktop fixed right-side navigation sidebar (RTL start edge) */}
      <aside
        aria-label="ناوبری جانبی"
        className={`hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen lg:shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-sidebar)] transition-[width] duration-200 ease-out select-none ${
          isCollapsed ? 'w-[76px]' : 'w-[256px]'
        }`}
      >
        {/* Brand header row */}
        <div
          className={`h-14 flex items-center border-b border-[var(--border-hairline)] shrink-0 ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!isCollapsed && (
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="flex items-center gap-2.5 min-w-0 cursor-pointer group"
            >
              <BrandLogoMark className="w-8 h-8 shrink-0 drop-shadow-xs" />
              <div className="min-w-0 text-right leading-tight">
                <span className="block font-serif text-[17px] font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap group-hover:text-[var(--accent-ink)] transition-colors">
                  {BRAND_NAME}
                </span>
                <span className="block text-[10px] font-medium text-[var(--text-muted)] truncate whitespace-nowrap">
                  یادگیری و آزمون هوشمند
                </span>
              </div>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsCollapsed((prev) => !prev)}
            title={isCollapsed ? 'باز کردن نوار کناری' : 'جمع کردن نوار کناری'}
            aria-label={isCollapsed ? 'باز کردن نوار کناری' : 'جمع کردن نوار کناری'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] transition-colors cursor-pointer shrink-0"
          >
            {isCollapsed ? (
              <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelRightClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Quick Search trigger */}
        <div className={isCollapsed ? 'p-2.5' : 'px-3 pt-3.5 pb-1'}>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="جستجوی سریع (Ctrl+K)"
            aria-label="جستجوی سریع"
            className={`w-full flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer ${
              isCollapsed ? 'h-9 justify-center' : 'h-9 justify-between px-3 text-xs'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              {!isCollapsed && <span className="truncate">جستجوی سریع...</span>}
            </span>
            {!isCollapsed && (
              <kbd
                dir="ltr"
                className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] shrink-0"
              >
                Ctrl K
              </kbd>
            )}
          </button>
        </div>

        {/* Navigation groups */}
        <nav
          aria-label="بخش‌های برنامه"
          className={`flex-1 overflow-y-auto space-y-5 ${isCollapsed ? 'px-2.5 py-3' : 'px-3 py-4'}`}
        >
          <div className="space-y-1">
            {!isCollapsed && (
              <p className="px-2.5 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                تمرین و آزمون
              </p>
            )}
            {practiceItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  title={isCollapsed ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    isCollapsed
                      ? 'h-10 justify-center'
                      : 'h-10 gap-2.5 px-2.5'
                  } ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)] border border-[var(--border-hairline)]'
                      : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[var(--accent-ink)]' : 'text-[var(--text-muted)]'
                    }`}
                    aria-hidden="true"
                  />
                  {!isCollapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            {!isCollapsed && (
              <p className="px-2.5 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                بانک دانش و ابزارها
              </p>
            )}
            {libraryItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  title={isCollapsed ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    isCollapsed
                      ? 'h-10 justify-center'
                      : 'h-10 gap-2.5 px-2.5'
                  } ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)] border border-[var(--border-hairline)]'
                      : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[var(--accent-ink)]' : 'text-[var(--text-muted)]'
                    }`}
                    aria-hidden="true"
                  />
                  {!isCollapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Theme switcher & active profile footer */}
        <div
          className={`border-t border-[var(--border-hairline)] space-y-2.5 shrink-0 ${
            isCollapsed ? 'p-2.5' : 'p-3'
          }`}
        >
          {isCollapsed ? (
            <button
              type="button"
              onClick={() => {
                const idx = THEME_OPTIONS.findIndex((o) => o.id === theme);
                const next = THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length];
                onChangeTheme(next.id);
              }}
              title="تغییر تم نمایش"
              aria-label="تغییر تم نمایش"
              className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer"
            >
              {renderThemeIcon(theme, 'w-4 h-4')}
            </button>
          ) : (
            <div
              role="group"
              aria-label="انتخاب تم نمایش"
              className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1"
            >
              {THEME_OPTIONS.map((opt) => {
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeTheme(opt.id)}
                    title={`تم ${opt.label}`}
                    aria-pressed={active}
                    className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {renderThemeIcon(opt.id, 'w-3 h-3')}
                    <span>{opt.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => handleNavigate('profile')}
            title={`پروفایل: ${activeProfile.displayName}`}
            aria-label="پروفایل و سابقه شخصی"
            className={`w-full flex items-center rounded-lg border transition-colors cursor-pointer text-right ${
              isCollapsed ? 'p-1.5 justify-center' : 'p-2 gap-2.5'
            } ${
              activeView === 'profile'
                ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle-hover)]'
            }`}
          >
            <span
              className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 select-none"
              style={{backgroundColor: activeProfile.avatarColor}}
              aria-hidden="true"
            >
              {getProfileInitials(activeProfile.displayName)}
            </span>
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {activeProfile.displayName}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] tabular-nums truncate">
                  {formatPersianNumber(activeProfile.totalScore)} امتیاز ·{' '}
                  {formatPersianNumber(activeProfile.totalAnswered)} پاسخ
                </p>
              </div>
            )}
          </button>
        </div>
      </aside>

      {/* Main workspace column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact sticky top utility bar (desktop h-14, mobile h-12 + safe-area) */}
        <header className="sticky top-0 z-30 pt-safe border-b border-[var(--border-hairline)] bg-[var(--header-bg)] backdrop-blur-md">
          <div className="w-full h-12 lg:h-14 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => handleNavigate('dashboard')}
                className="lg:hidden min-w-[38px] min-h-[38px] flex items-center justify-center shrink-0 cursor-pointer rounded-lg active:scale-95 transition-transform"
                aria-label="صفحه پیشخوان دانانما"
              >
                <BrandLogoMark className="w-7 h-7 shrink-0" />
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-[var(--text-primary)] truncate whitespace-nowrap">
                  {currentMeta.title}
                </span>
                <span
                  aria-hidden="true"
                  className="hidden sm:inline text-[var(--text-muted)] text-xs"
                >
                  ·
                </span>
                <span className="hidden sm:inline text-xs text-[var(--text-muted)] truncate whitespace-nowrap">
                  {currentMeta.subtitle}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenCommandPalette}
                aria-label="جستجوی سریع"
                title="جستجوی سریع (Ctrl+K)"
                className="lg:hidden w-10 h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] active:scale-95 transition-transform cursor-pointer"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
              </button>
              <div className="hidden sm:block">
                <PWAInstallButton onInstalledFallbackClick={() => handleNavigate('curate')} />
              </div>
              <button
                type="button"
                onClick={() => handleNavigate('profile')}
                aria-label="پروفایل و سابقه شخصی"
                className="lg:hidden w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0 active:scale-95 transition-transform cursor-pointer"
                style={{backgroundColor: activeProfile.avatarColor}}
              >
                {getProfileInitials(activeProfile.displayName)}
              </button>
            </div>
          </div>
        </header>

        {/* Optional quiet top notification banner */}
        {banner && (
          <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 sm:px-6 lg:px-8 py-2.5">
            <div className="app-page-container flex items-center justify-between gap-4 text-xs text-[var(--text-primary)]">
              <span>{banner}</span>
              {onDismissBanner && (
                <button
                  type="button"
                  onClick={onDismissBanner}
                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded cursor-pointer"
                  aria-label="بستن اعلان"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main view content (extra bottom padding on mobile for fixed tab bar + safe area) */}
        <main className="flex-1 min-w-0 mobile-main-pad">{children}</main>

        {/* Quiet desktop/tablet footer */}
        <footer className="hidden lg:block border-t border-[var(--border-hairline)] py-4 px-8 text-xs text-[var(--text-muted)]">
          <div className="app-page-container flex flex-wrap items-center justify-between gap-4">
            <span>
              {BRAND_NAME} — {BRAND_SUBTITLE}
            </span>
            <span className="tabular-nums">
              {formatPersianNumber(questionCount)} پرسش فعال · نسخه پایگاه {formatPersianNumber(schemaVersion)}
            </span>
          </div>
        </footer>
      </div>

      {/* Mobile fixed bottom navigation bar (h-14 = 56px + safe-area inset) */}
      <nav
        aria-label="ناوبری پایین صفحه"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe border-t border-[var(--border-hairline)] bg-[var(--header-bg)] backdrop-blur-md"
      >
        <div className="h-14 grid grid-cols-5 items-center px-1">
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors active:scale-95 cursor-pointer ${
                  active ? 'text-[var(--accent-ink)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <Icon className="w-[19px] h-[19px]" aria-hidden="true" />
                <span className="truncate max-w-full px-1">{item.mobileLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-expanded={isMobileMenuOpen}
            className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors active:scale-95 cursor-pointer ${
              isSecondaryActive || isMobileMenuOpen
                ? 'text-[var(--accent-ink)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            <Menu className="w-[19px] h-[19px]" aria-hidden="true" />
            <span>بیشتر</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" bottom sheet drawer */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex items-end" role="dialog" aria-modal="true" aria-label="سایر بخش‌ها و تنظیمات">
            <motion.button
              type="button"
              initial={{opacity: 0}}
              animate={{opacity: 1}}
              exit={{opacity: 0}}
              transition={{duration: 0.16}}
              onClick={() => setIsMobileMenuOpen(false)}
              aria-label="بستن منو"
              className="absolute inset-0 bg-[var(--surface-overlay)] backdrop-blur-[2px] cursor-pointer"
            />
            <motion.div
              initial={{y: '100%'}}
              animate={{y: 0}}
              exit={{y: '100%'}}
              transition={{duration: 0.2, ease: [0.16, 1, 0.3, 1]}}
              className="relative w-full max-h-[85dvh] flex flex-col rounded-t-2xl border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--popover-shadow)] pb-safe"
            >
              <div className="shrink-0 px-4 pt-3 pb-3 border-b border-[var(--border-hairline)] space-y-3">
                <div className="w-10 h-1 rounded-full bg-[var(--border-strong)]/40 mx-auto" aria-hidden="true" />
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => handleNavigate('profile')}
                    className="flex items-center gap-3 min-w-0 flex-1 text-right cursor-pointer min-h-[44px]"
                  >
                    <span
                      className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0"
                      style={{backgroundColor: activeProfile.avatarColor}}
                      aria-hidden="true"
                    >
                      {getProfileInitials(activeProfile.displayName)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {activeProfile.displayName}
                      </p>
                      <p className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                        {formatPersianNumber(activeProfile.totalScore)} امتیاز ·{' '}
                        {formatPersianNumber(activeProfile.totalAnswered)} پاسخ
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
                    aria-label="بستن"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-4">
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleNavigate('profile')}
                    className={`flex items-center gap-3 min-h-[48px] rounded-xl px-3.5 py-3 text-sm font-medium transition-colors cursor-pointer ${
                      activeView === 'profile'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <User className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>پروفایل و سابقه شخصی</span>
                  </button>
                  {mobileSecondaryItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`flex items-center gap-3 min-h-[48px] rounded-xl px-3.5 py-3 text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onOpenCommandPalette();
                    }}
                    className="flex items-center gap-3 min-h-[48px] rounded-xl px-3.5 py-3 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                  >
                    <FolderKanban className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <span>جستجوی سریع در سوالات</span>
                  </button>
                </div>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                  <p className="text-xs font-medium text-[var(--text-muted)]">تم نمایش</p>
                  <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                    {THEME_OPTIONS.map((opt) => {
                      const active = theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeTheme(opt.id)}
                          className={`min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {renderThemeIcon(opt.id)}
                          <span>{opt.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="sm:hidden pb-2">
                  <PWAInstallButton
                    variant="mobile"
                    onInstalledFallbackClick={() => handleNavigate('curate')}
                  />
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
