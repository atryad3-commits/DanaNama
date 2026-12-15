import React, {useState} from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Loader2,
  Monitor,
  Network,
  Palette,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {httpSyncTransport, SyncReport} from '../storage/networkSync';
import {
  CURRENT_SCHEMA_VERSION,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  SyncNodeInfo,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {
  downloadTextFile,
  formatPersianDate,
  formatPersianNumber,
  parseImportedQuestionsText,
  questionsToCsv,
} from '../utils/importExport';

interface BackupSettingsViewProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  onExportBackup: () => Promise<KnowledgeBackupPayload>;
  onRestoreBackup: (
    payload: KnowledgeBackupPayload,
    strategy: 'merge' | 'replace'
  ) => Promise<{added: number; merged: number; total: number}>;
  onRunNetworkSync: (customServerUrl?: string) => Promise<SyncReport>;
  onToggleAutoSync: (enabled: boolean) => Promise<void>;
}

export const BackupSettingsView: React.FC<BackupSettingsViewProps> = ({
  questions,
  meta,
  theme,
  onChangeTheme,
  onExportBackup,
  onRestoreBackup,
  onRunNetworkSync,
  onToggleAutoSync,
}) => {
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [restoreStrategy, setRestoreStrategy] = useState<'merge' | 'replace'>('merge');
  const [statusMessage, setStatusMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(
    null
  );

  // Network sync state
  const [serverUrlInput, setServerUrlInput] = useState(meta.networkSyncUrl || '');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPinging, setIsPinging] = useState(false);
  const [serverInfo, setServerInfo] = useState<SyncNodeInfo | null>(null);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const totalExposures = questions.reduce((sum, q) => sum + q.shownCount, 0);

  const handlePingServer = async () => {
    setIsPinging(true);
    setSyncError(null);
    try {
      const info = await httpSyncTransport.ping(serverUrlInput);
      setServerInfo(info);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'خطا در بررسی وضعیت سرور');
    } finally {
      setIsPinging(false);
    }
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    setSyncError(null);
    setSyncReport(null);
    try {
      const report = await onRunNetworkSync(serverUrlInput);
      setSyncReport(report);
      const info = await httpSyncTransport.ping(serverUrlInput).catch(() => null);
      if (info) setServerInfo(info);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'خطا در همگام‌سازی شبکه');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDownloadJsonBackup = async () => {
    const payload = await onExportBackup();
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      `dananama-backup-v${CURRENT_SCHEMA_VERSION}-${dateStamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    setStatusMessage({
      type: 'ok',
      text: 'فایل پشتیبان کامل (شامل تمامی سوالات، تعداد نمایش، سابقه پاسخ‌ها و شناسه همگام‌سازی) آماده دانلود شد.',
    });
  };

  const handleDownloadCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = questionsToCsv(questions);
    downloadTextFile(`dananama-questions-${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    setStatusMessage({
      type: 'ok',
      text: 'خروجی CSV سازگار با Microsoft Excel در ویندوز دانلود شد.',
    });
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMessage(null);
    try {
      const text = await file.text();
      const parsed = parseImportedQuestionsText(text, file.name);
      if (!parsed.isBackupPayload || !parsed.backupPayload) {
        setStatusMessage({
          type: 'err',
          text: 'این فایل فرمت پشتیبان کامل دانانما را ندارد. برای افزودن فایل سوالات ساده از بخش «ارتقای بانک» استفاده کنید.',
        });
        return;
      }
      const res = await onRestoreBackup(parsed.backupPayload, restoreStrategy);
      setStatusMessage({
        type: 'ok',
        text: `بازیابی انجام شد: ${formatPersianNumber(res.added)} سوال جدید و ${formatPersianNumber(res.merged)} سوال ادغام‌شده (مجموع: ${formatPersianNumber(res.total)}).`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در بازیابی فایل پشتیبان.',
      });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 py-8 space-y-8">
      <div className="pb-4 border-b border-[var(--border-hairline)]">
        <h1 className="font-serif text-2xl font-bold text-[var(--text-primary)]">
          ظاهر، شبکه، همگام‌سازی و پشتیبان‌گیری
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          شخصی‌سازی تم ظاهری، همگام‌سازی دوطرفه در شبکه محلی و مدیریت دیتابیس نسخه‌بندی‌شده (Schema v
          {formatPersianNumber(CURRENT_SCHEMA_VERSION)})
        </p>
      </div>

      {/* Appearance & Theme Selector Panel */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-2.5 pb-4 border-b border-[var(--border-hairline)]">
          <Palette className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
          <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
            رنگ‌بندی و تم ظاهری برنامه
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {THEME_OPTIONS.map((opt) => {
            const isSelected = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeTheme(opt.id)}
                aria-pressed={isSelected}
                className={`text-right rounded-xl border p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4 ${
                  isSelected
                    ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-serif text-base font-bold text-[var(--text-primary)]">
                    {opt.label}
                  </span>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {opt.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="w-4 h-4 rounded border border-black/15"
                        style={{backgroundColor: hex}}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {opt.description}
                </p>
                <div className="text-xs font-semibold text-[var(--accent-ink)]">
                  {isSelected ? 'تم فعال فعلی' : 'انتخاب این تم'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Network Sync & Multi-Device Architecture Panel */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-6 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <Network className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              همگام‌سازی شبکه و اتصال کلاینت-سرور
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
            <span>
              شناسه گره محلی:{' '}
              <span className="font-mono text-[var(--text-primary)]">{meta.deviceId}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              نسخه اسکیما:{' '}
              <span className="font-mono text-[var(--text-primary)]">v{meta.schemaVersion}</span>
            </span>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          تمامی رکوردها دارای شناسه یکتا، شماره بازبینی (Revision)، زمان آخرین ویرایش و نشانگر حذف منطقی (Tombstone) هستند. با همگام‌سازی دوطرفه، سوالات جدید، اصلاحات پاسخ، تعداد نمایش و تاریخچه پاسخ‌ها بدون تداخل میان چند رایانه ویندوزی روی شبکه همگام می‌شوند.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-6">
            <label
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              htmlFor="sync-server-url"
            >
              نشانی سرور شبکه (خالی = سرور فعلی برنامه؛ یا مثلاً http://192.168.1.10:3000)
            </label>
            <input
              id="sync-server-url"
              type="url"
              dir="ltr"
              value={serverUrlInput}
              onChange={(e) => setServerUrlInput(e.target.value)}
              placeholder="پیش‌فرض: سرور میزبان فعلی"
              className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="button"
              disabled={isPinging || !isOnline}
              onClick={() => void handlePingServer()}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {isPinging ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Network className="w-4 h-4" aria-hidden="true" />
              )}
              <span>بررسی اتصال سرور</span>
            </button>
          </div>

          <div className="md:col-span-3">
            <button
              type="button"
              disabled={isSyncing || !isOnline}
              onClick={() => void handleSyncNow()}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {isSyncing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>همگام‌سازی دوطرفه</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={meta.autoNetworkSync}
              onChange={(e) => void onToggleAutoSync(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer"
            />
            <span>همگام‌سازی خودکار با سرور پس از تغییرات و ثبت پاسخ (در حالت آنلاین)</span>
          </label>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            آخرین همگام‌سازی: {formatPersianDate(meta.lastSyncedAt)}
          </span>
        </div>

        {syncError && (
          <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger-text)]">
            {syncError}
          </div>
        )}

        {serverInfo && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--text-secondary)]">
            <div>
              <span>گره سرور: </span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {serverInfo.serverNodeId}
              </span>
            </div>
            <div className="tabular-nums">
              سوالات فعال در سرور:{' '}
              <strong className="text-[var(--text-primary)]">
                {formatPersianNumber(serverInfo.activeQuestions)}
              </strong>
            </div>
            <div className="tabular-nums">
              آخرین بروزرسانی سرور: {formatPersianDate(serverInfo.lastUpdatedAt)}
            </div>
          </div>
        )}

        {syncReport && (
          <div className="rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success-text)] flex flex-wrap items-center gap-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              همگام‌سازی با گره <span className="font-mono">{syncReport.serverNodeId}</span> انجام شد —
              ارسال‌شده: {formatPersianNumber(syncReport.pushedCount)} · دریافت جدید:{' '}
              {formatPersianNumber(syncReport.pulledInserted)} · ادغام‌شده:{' '}
              {formatPersianNumber(syncReport.pulledMerged)} · کل سوالات سرور:{' '}
              {formatPersianNumber(syncReport.serverTotalQuestions)}
            </span>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Windows PWA Installation Panel */}
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
            <Monitor className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              وضعیت برنامه ویندوز (PWA)
            </h2>
          </div>

          {isInstalled ? (
            <div className="flex items-start gap-3 rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] p-4 text-xs text-[var(--success-text)] leading-relaxed">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                برنامه اکنون در حالت مستقل دسکتاپ (Standalone) اجرا می‌شود و برای استفاده آفلاین و سریع آماده است.
              </span>
            </div>
          ) : (
            <div className="space-y-4 text-sm text-[var(--text-secondary)] leading-relaxed">
              <p>
                می‌توانید «دانانما» را به‌عنوان یک نرم‌افزار مستقل روی ویندوز ۱۱ یا ۱۰ نصب کنید تا بدون نوار مرورگر، با آیکون اختصاصی در منوی Start و دسترسی کامل آفلاین کار کند.
              </p>
              {isInstallable ? (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>نصب مستقیم روی ویندوز</span>
                </button>
              ) : (
                <ol className="list-decimal pr-5 space-y-1.5 text-xs text-[var(--text-secondary)]">
                  <li>در مرورگر Edge یا Chrome روی دکمه نصب در نوار آدرس بالا کلیک کنید.</li>
                  <li>
                    گزینه <strong className="text-[var(--text-primary)]">Install دانانما</strong> را تایید کنید تا میانبر دسکتاپ ساخته شود.
                  </li>
                </ol>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-[var(--border-hairline)] grid grid-cols-3 gap-4 text-xs">
            <div>
              <p className="text-[var(--text-muted)]">تعداد سوالات</p>
              <p className="mt-1 text-lg font-bold text-[var(--text-primary)] tabular-nums">
                {formatPersianNumber(questions.length)}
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
                {formatPersianNumber(meta.totalAnswered)}
              </p>
            </div>
          </div>
        </section>

        {/* Backup Export & Restore Panel */}
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
            <Database className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              خروجی و بازیابی دیتابیس دائمی
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            تمام سوالات، امتیازات، تعداد دفعات نمایش هر سوال و سابقه پاسخ‌های قبلی شما در دیتابیس محلی IndexedDB ذخیره می‌شوند و در فرمت استاندارد قابل ارتقا (Schema v
            {formatPersianNumber(CURRENT_SCHEMA_VERSION)}) قابل خروجی گرفتن هستند.
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleDownloadJsonBackup()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>دانلود بکاپ کامل (JSON)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>خروجی اکسل (CSV)</span>
            </button>
          </div>

          <div className="pt-5 border-t border-[var(--border-hairline)] space-y-3">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              بازیابی از فایل بکاپ JSON
            </p>
            <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restore-strategy"
                  checked={restoreStrategy === 'merge'}
                  onChange={() => setRestoreStrategy('merge')}
                  className="accent-[var(--accent)]"
                />
                <span>ادغام هوشمند (حفظ داده‌های فعلی و افزودن موارد جدید)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restore-strategy"
                  checked={restoreStrategy === 'replace'}
                  onChange={() => setRestoreStrategy('replace')}
                  className="accent-[var(--accent)]"
                />
                <span>جایگزینی کامل</span>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer">
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>انتخاب فایل بکاپ JSON و بازیابی</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleRestoreFile}
                className="sr-only"
              />
            </label>
          </div>

          {statusMessage && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs ${
                statusMessage.type === 'ok'
                  ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                  : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
              }`}
            >
              {statusMessage.text}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
