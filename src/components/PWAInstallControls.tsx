import React, {useState} from 'react';
import {Download, Monitor, WifiOff, X} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onInstalledFallbackClick?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({onInstalledFallbackClick}) => {
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const [showWindowsGuide, setShowWindowsGuide] = useState(false);

  if (isInstalled) {
    if (onInstalledFallbackClick) {
      return (
        <button
          type="button"
          onClick={onInstalledFallbackClick}
          className="px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-ink)]"
        >
          گردآوری سوال جدید
        </button>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowWindowsGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-ink)]"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>نصب روی ویندوز</span>
      </button>

      {showWindowsGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--surface-overlay)] backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="windows-pwa-title"
        >
          <div className="w-full max-w-md rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 shadow-[var(--popover-shadow)]">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
              <div className="flex items-center gap-2.5">
                <Monitor className="w-5 h-5 text-[var(--accent-ink)] shrink-0" aria-hidden="true" />
                <h3
                  id="windows-pwa-title"
                  className="font-serif text-lg font-bold text-[var(--text-primary)]"
                >
                  نصب دانانما روی دسکتاپ ویندوز
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowWindowsGuide(false)}
                className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-md cursor-pointer"
                aria-label="بستن راهنما"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
              <p>
                این برنامه به‌صورت کامل از استاندارد اپلیکیشن دسکتاپ ویندوز (PWA) پشتیبانی می‌کند و پس از نصب، در پنجره مستقل و حتی بدون اینترنت اجرا می‌شود:
              </p>
              <ol className="list-decimal pr-5 space-y-2">
                <li>
                  در مرورگر <strong className="text-[var(--text-primary)]">Microsoft Edge</strong> یا{' '}
                  <strong className="text-[var(--text-primary)]">Google Chrome</strong> در نوار آدرس بالا روی آیکون نصب (علامت مانیتور/پلاس) کلیک کنید.
                </li>
                <li>
                  یا از منوی سه‌نقطه مرورگر مسیر{' '}
                  <span className="font-mono text-xs bg-[var(--bg-subtle)] text-[var(--text-primary)] px-1.5 py-0.5 rounded">
                    Apps &gt; Install this site as an app
                  </span>{' '}
                  را انتخاب نمایید.
                </li>
                <li>
                  پس از تایید، آیکون <strong className="text-[var(--text-primary)]">دانانما</strong> روی دسکتاپ و منوی Start ویندوز قرار می‌گیرد.
                </li>
              </ol>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowWindowsGuide(false)}
                className="px-4 py-2 text-xs font-medium text-white bg-[var(--accent)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        </div>
      )}
    </>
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
