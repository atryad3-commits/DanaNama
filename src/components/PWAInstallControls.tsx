import React, {useEffect, useState} from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HardDriveDownload,
  Monitor,
  Server,
  Smartphone,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';
import {
  getApkDownloadUrl,
  getStoredApiBaseUrl,
  isNativeCapacitorApp,
  setStoredApiBaseUrl,
} from '../utils/apiBase';
import {formatPersianNumber} from '../utils/importExport';

type InstallTab = 'android' | 'ios' | 'desktop';

interface InstallModalProps {
  open: boolean;
  initialTab?: InstallTab;
  onClose: () => void;
}

function detectDefaultTab(): InstallTab {
  if (typeof navigator === 'undefined') return 'android';
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'android';
}

export const InstallAppModal: React.FC<InstallModalProps> = ({
  open,
  initialTab,
  onClose,
}) => {
  const {isInstallable, isInstalled, isNativeApp, install} = usePWAInstall();
  const [activeTab, setActiveTab] = useState<InstallTab>(() => initialTab || detectDefaultTab());
  const apkUrl = getApkDownloadUrl();

  useEffect(() => {
    if (!open) return;
    if (initialTab) setActiveTab(initialTab);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, initialTab, onClose]);

  if (!open) return null;

  const tabs: Array<{id: InstallTab; label: string; icon: React.ReactNode}> = [
    {id: 'android', label: 'اندروید (APK)', icon: <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />},
    {id: 'ios', label: 'آیفون (iOS)', icon: <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />},
    {id: 'desktop', label: 'ویندوز و دسکتاپ', icon: <Monitor className="w-3.5 h-3.5" aria-hidden="true" />},
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--surface-overlay)] backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-app-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 sm:p-6 pb-safe shadow-[var(--popover-shadow)]">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            </div>
            <div>
              <h3
                id="install-app-modal-title"
                className="font-serif text-lg font-bold text-[var(--text-primary)]"
              >
                نصب اپلیکیشن دانانما و دریافت APK
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                اجرای کامل آفلاین روی موبایل و دسکتاپ بدون نیاز به اینترنت
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-md cursor-pointer"
            aria-label="بستن پنجره نصب"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Platform tabs */}
        <div
          className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-input)] p-1 border border-[var(--border-hairline)]"
          role="tablist"
          aria-label="انتخاب پلتفرم نصب"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--card-shadow)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Android tab */}
        {activeTab === 'android' && (
          <div className="mt-5 space-y-4 text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
            {isNativeApp ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] p-3.5 text-xs text-[var(--success-text)]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  هم‌اکنون درون اپلیکیشن اندروید (APK) دانانما هستید. تمامی آزمون‌ها و بانک سوالات داخلی به‌صورت کاملاً آفلاین در دسترس است.
                </span>
              </div>
            ) : (
              <>
                <p>
                  دانانما برای اندروید دو روش نصب کاملاً آفلاین دارد: دریافت فایل نصبی{' '}
                  <strong className="text-[var(--text-primary)]">APK</strong> (مبتنی بر Capacitor) و نصب سریع وب‌اپلیکیشن (PWA).
                </p>

                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-2">
                      <HardDriveDownload className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
                      <span>۱. دریافت فایل نصبی اندروید (APK)</span>
                    </span>
                  </div>

                  {apkUrl ? (
                    <a
                      href={apkUrl}
                      download="DanaNama-android.apk"
                      rel="noopener noreferrer"
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors"
                    >
                      <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>دانلود مستقیم DanaNama-android.apk</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
                    </a>
                  ) : (
                    <ol className="list-decimal pr-5 space-y-1.5 text-xs leading-relaxed">
                      <li>
                        کد پروژه را به GitHub منتقل کنید. فایل آماده ساخت در مسیر{' '}
                        <span dir="ltr" className="font-mono text-[var(--text-primary)]">android-ci/build-android-apk.yml</span>{' '}
                        قرار دارد.
                      </li>
                      <li>
                        در وب‌سایت GitHub محتوای آن فایل را در{' '}
                        <span dir="ltr" className="font-mono text-[var(--text-primary)]">.github/workflows/build-android-apk.yml</span>{' '}
                        ذخیره کنید تا ساخت خودکار APK فعال شود.
                      </li>
                      <li>
                        پس از اتمام اجرا در تب <strong className="text-[var(--text-primary)]">Actions</strong>، خروجی{' '}
                        <span dir="ltr" className="font-mono text-[var(--text-primary)]">DanaNama-android-apk</span> را دانلود و روی گوشی نصب کنید.
                      </li>
                    </ol>
                  )}

                  <p className="text-[11px] text-[var(--text-muted)]">
                    راهنمای کامل ساخت و امضای نسخه انتشار در فایل <span dir="ltr" className="font-mono">ANDROID_APK_GUIDE.md</span> داخل پروژه قرار دارد.
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-2.5">
                  <span className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
                    <span>۲. نصب فوری از مرورگر اندروید (PWA)</span>
                  </span>
                  {isInstallable ? (
                    <button
                      type="button"
                      onClick={() => void install()}
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-ink)] hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>نصب سریع وب‌اپلیکیشن روی گوشی</span>
                    </button>
                  ) : isInstalled ? (
                    <p className="text-xs text-[var(--success-text)]">
                      نسخه وب‌اپلیکیشن هم‌اکنون روی این دستگاه نصب است.
                    </p>
                  ) : (
                    <p className="text-xs leading-relaxed">
                      در مرورگر Chrome اندروید، منوی سه‌نقطه بالا را بزنید و گزینه{' '}
                      <strong className="text-[var(--text-primary)]">Add to Home screen / Install app</strong> را انتخاب کنید تا دانانما با آیکون اختصاصی و پشتیبانی آفلاین نصب شود.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* iOS tab */}
        {activeTab === 'ios' && (
          <div className="mt-5 space-y-3 text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
            <p>
              سیستم‌عامل iOS از نصب فایل APK پشتیبانی نمی‌کند، اما می‌توانید نسخه تمام‌صفحه و آفلاین دانانما را روی آیفون و آیپد نصب کنید:
            </p>
            <ol className="list-decimal pr-5 space-y-2 text-xs">
              <li>
                سایت را در مرورگر <strong className="text-[var(--text-primary)]">Safari</strong> باز کنید.
              </li>
              <li>
                دکمه اشتراک‌گذاری (<span dir="ltr" className="font-mono text-[var(--text-primary)]">Share</span>) در نوار پایین را بزنید.
              </li>
              <li>
                گزینه <strong className="text-[var(--text-primary)]">Add to Home Screen</strong> و سپس <strong className="text-[var(--text-primary)]">Add</strong> را لمس کنید.
              </li>
              <li>
                آیکون <strong className="text-[var(--text-primary)]">دانانما</strong> روی صفحه اصلی قرار می‌گیرد و بدون نوار مرورگر و آفلاین اجرا می‌شود.
              </li>
            </ol>
          </div>
        )}

        {/* Desktop tab */}
        {activeTab === 'desktop' && (
          <div className="mt-5 space-y-4 text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
            {isInstalled ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] p-3.5 text-xs text-[var(--success-text)]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>برنامه اکنون در حالت مستقل (Standalone) اجرا می‌شود و برای استفاده آفلاین آماده است.</span>
              </div>
            ) : (
              <>
                <p>
                  می‌توانید دانانما را به‌صورت اپلیکیشن مستقل روی ویندوز، مک یا لینوکس نصب کنید تا بدون نوار مرورگر و حتی آفلاین اجرا شود:
                </p>
                {isInstallable ? (
                  <button
                    type="button"
                    onClick={() => void install()}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>نصب مستقیم روی دسکتاپ</span>
                  </button>
                ) : (
                  <ol className="list-decimal pr-5 space-y-2 text-xs">
                    <li>
                      در مرورگر <strong className="text-[var(--text-primary)]">Edge</strong> یا{' '}
                      <strong className="text-[var(--text-primary)]">Chrome</strong> روی آیکون نصب در نوار آدرس بالا کلیک کنید.
                    </li>
                    <li>
                      یا از منوی سه‌نقطه مرورگر مسیر{' '}
                      <span dir="ltr" className="font-mono text-[11px] bg-[var(--bg-subtle)] text-[var(--text-primary)] px-1.5 py-0.5 rounded">
                        Apps &gt; Install this site as an app
                      </span>{' '}
                      را انتخاب کنید.
                    </li>
                    <li>
                      پس از تایید، آیکون <strong className="text-[var(--text-primary)]">دانانما</strong> روی دسکتاپ و منوی شروع قرار می‌گیرد.
                    </li>
                  </ol>
                )}
              </>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end border-t border-[var(--border-hairline)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
          >
            بستن
          </button>
        </div>
      </div>
    </div>
  );
};

interface PWAInstallButtonProps {
  onInstalledFallbackClick?: () => void;
  variant?: 'header' | 'mobile';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  onInstalledFallbackClick,
  variant = 'header',
}) => {
  const {isInstalled} = usePWAInstall();
  const [showModal, setShowModal] = useState(false);

  if (isInstalled) {
    if (onInstalledFallbackClick) {
      return (
        <button
          type="button"
          onClick={onInstalledFallbackClick}
          className={
            variant === 'mobile'
              ? 'w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[var(--accent)] rounded-xl hover:bg-[var(--accent-hover)] transition-colors cursor-pointer'
              : 'px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-ink)]'
          }
        >
          گردآوری سوال جدید
        </button>
      );
    }
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowModal(true)}
        className={
          variant === 'mobile'
            ? 'w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[var(--accent)] rounded-xl hover:bg-[var(--accent-hover)] transition-colors cursor-pointer'
            : 'inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-ink)]'
        }
      >
        <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{variant === 'mobile' ? 'نصب اپلیکیشن و دریافت APK' : 'نصب اپلیکیشن'}</span>
      </button>

      <InstallAppModal open={showModal} onClose={() => setShowModal(false)} />
    </>
  );
};

interface MobileInstallSettingsCardProps {
  questionsCount: number;
  totalExposures: number;
  totalAnswered: number;
  nextCodePreview: string;
}

export const MobileInstallSettingsCard: React.FC<MobileInstallSettingsCardProps> = ({
  questionsCount,
  totalExposures,
  totalAnswered,
  nextCodePreview,
}) => {
  const {isInstallable, isInstalled, isNativeApp, install} = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState(() => getStoredApiBaseUrl());
  const [apiBaseNotice, setApiBaseNotice] = useState<{type: 'ok' | 'err'; text: string} | null>(
    null
  );
  const apkUrl = getApkDownloadUrl();
  const nativeMode = isNativeApp || isNativeCapacitorApp();

  const handleSaveApiBase = () => {
    try {
      const saved = setStoredApiBaseUrl(apiBaseInput);
      setApiBaseInput(saved);
      setApiBaseNotice({
        type: 'ok',
        text: saved
          ? 'نشانی سرور آنلاین با موفقیت ذخیره شد.'
          : 'نشانی سرور پاک شد و برنامه به حالت پیش‌فرض بازگشت.',
      });
    } catch (err) {
      setApiBaseNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ذخیره آدرس سرور.',
      });
    }
  };

  const handleClearApiBase = () => {
    setStoredApiBaseUrl('');
    setApiBaseInput('');
    setApiBaseNotice({
      type: 'ok',
      text: 'نشانی سرور حذف شد. تمامی قابلیت‌های آفلاین همچنان فعال هستند.',
    });
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-[var(--card-shadow)]">
      <div className="flex items-center justify-between gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2.5">
          <Smartphone className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
          <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
            نصب موبایل، دریافت APK و دسکتاپ
          </h2>
        </div>
        {nativeMode && (
          <span className="text-[11px] font-semibold text-[var(--success-text)] bg-[var(--success-soft)] border border-[var(--success-border)] px-2.5 py-0.5 rounded-md">
            نسخه APK فعال
          </span>
        )}
      </div>

      {nativeMode ? (
        <div className="flex items-start gap-3 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] p-4 text-xs text-[var(--success-text)] leading-relaxed">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            برنامه اکنون به‌عنوان اپلیکیشن بومی اندروید (APK) اجرا می‌شود و بانک سوالات داخلی به‌صورت کامل آفلاین در دسترس است.
          </span>
        </div>
      ) : isInstalled ? (
        <div className="flex items-start gap-3 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] p-4 text-xs text-[var(--success-text)] leading-relaxed">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            برنامه اکنون در حالت مستقل (Standalone) نصب شده است. همچنان می‌توانید برای گوشی اندروید فایل نصبی APK را نیز دریافت کنید.
          </span>
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          «دانانما» هم به‌صورت فایل نصبی <strong className="text-[var(--text-primary)]">Android APK</strong> (اجرای کامل آفلاین با Capacitor) و هم به‌عنوان وب‌اپلیکیشن (PWA) روی اندروید، آیفون و ویندوز قابل نصب است.
        </p>
      )}

      <div className="flex flex-wrap gap-2.5">
        {apkUrl && !nativeMode && (
          <a
            href={apkUrl}
            download="DanaNama-android.apk"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>دانلود فایل APK</span>
          </a>
        )}

        <button
          type="button"
          onClick={() => setShowModal(true)}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
            apkUrl && !nativeMode
              ? 'border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              : 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
          }`}
        >
          <HardDriveDownload className="w-4 h-4" aria-hidden="true" />
          <span>راهنمای دریافت APK و نصب روی موبایل</span>
        </button>

        {isInstallable && !nativeMode && (
          <button
            type="button"
            onClick={() => void install()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent-ink)] hover:opacity-90 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>نصب سریع وب‌اپلیکیشن (PWA)</span>
          </button>
        )}
      </div>

      {/* Optional Online Server URL for APK */}
      <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
        <label
          htmlFor="apk-api-base-url"
          className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
        >
          <Server className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
          <span>آدرس سرور آنلاین (اختیاری — مخصوص نسخه APK)</span>
        </label>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          آزمون‌ها، مرور لایتنر، جستجو، نشان‌شده‌ها و چاپ داخل APK بدون اینترنت و بدون نیاز به این فیلد کار می‌کنند. تنها برای گردآوری سوال جدید از وب یا تحلیل عمیق، نشانی سرور میزبان را وارد کنید.
        </p>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <input
            id="apk-api-base-url"
            type="url"
            dir="ltr"
            value={apiBaseInput}
            onChange={(e) => setApiBaseInput(e.target.value)}
            placeholder="https://your-dananama-server.example"
            className="flex-1 min-w-[180px] h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            onClick={handleSaveApiBase}
            className="h-9 px-3.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
          >
            ذخیره نشانی
          </button>
          {apiBaseInput && (
            <button
              type="button"
              onClick={handleClearApiBase}
              className="h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--danger-ink)] cursor-pointer"
              aria-label="حذف نشانی سرور"
              title="حذف نشانی سرور"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        {apiBaseNotice && (
          <p
            className={`text-[11px] ${
              apiBaseNotice.type === 'ok'
                ? 'text-[var(--success-text)]'
                : 'text-[var(--danger-ink)]'
            }`}
          >
            {apiBaseNotice.text}
          </p>
        )}
      </div>

      <div className="pt-4 border-t border-[var(--border-hairline)] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
        <div>
          <p className="text-[var(--text-muted)]">تعداد سوالات</p>
          <p className="mt-1 text-lg font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(questionsCount)}
          </p>
        </div>
        <div>
          <p className="text-[var(--text-muted)]">کل نمایش‌ها</p>
          <p className="mt-1 text-lg font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(totalExposures)}
          </p>
        </div>
        <div>
          <p className="text-[var(--text-muted)]">کل پاسخ‌ها</p>
          <p className="mt-1 text-lg font-bold text-[var(--text-primary)] tabular-nums">
            {formatPersianNumber(totalAnswered)}
          </p>
        </div>
        <div>
          <p className="text-[var(--text-muted)]">کد بعدی</p>
          <p dir="ltr" className="mt-1 text-sm font-mono font-bold text-[var(--accent-ink)] text-right">
            {nextCodePreview}
          </p>
        </div>
      </div>

      <InstallAppModal open={showModal} onClose={() => setShowModal(false)} />
    </section>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      className="fixed bottom-16 lg:bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2 text-xs font-medium text-[var(--warning-text)] shadow-[var(--popover-shadow)]"
      role="status"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>حالت آفلاین — آزمون و دیتابیس محلی به‌طور کامل در دسترس است.</span>
    </div>
  );
};
