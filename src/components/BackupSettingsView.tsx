import React, {useState} from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Loader2,
  Monitor,
  Network,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';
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
    <div className="mx-auto max-w-[1200px] px-6 py-8 space-y-8">
      <div className="pb-4 border-b border-[#E5E0D5]">
        <h1 className="font-serif text-2xl font-bold text-[#1C1917]">
          معماری شبکه، همگام‌سازی و پشتیبان‌گیری
        </h1>
        <p className="mt-1 text-sm text-[#57534E]">
          دیتابیس نسخه‌بندی‌شده (Schema v{formatPersianNumber(CURRENT_SCHEMA_VERSION)}) با قابلیت ارتقای خودکار، همگام‌سازی دوطرفه در شبکه محلی/سرور و خروجی کامل
        </p>
      </div>

      {/* Network Sync & Multi-Device Architecture Panel */}
      <section className="rounded-xl border border-[#E5E0D5] bg-white p-6 md:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E0D5]">
          <div className="flex items-center gap-2.5">
            <Network className="w-5 h-5 text-[#1E3A8A]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[#1C1917]">
              همگام‌سازی شبکه و اتصال کلاینت-سرور
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#57534E]">
            <span>
              شناسه گره محلی: <span className="font-mono text-[#1C1917]">{meta.deviceId}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              نسخه اسکیما: <span className="font-mono text-[#1C1917]">v{meta.schemaVersion}</span>
            </span>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#57534E]">
          تمامی رکوردها دارای شناسه یکتا، شماره بازبینی (Revision)، زمان آخرین ویرایش و نشانگر حذف منطقی (Tombstone) هستند. با همگام‌سازی دوطرفه، سوالات جدید، اصلاحات پاسخ، تعداد نمایش و تاریخچه پاسخ‌ها بدون تداخل میان چند رایانه ویندوزی روی شبکه همگام می‌شوند.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-[#44403C] mb-1.5" htmlFor="sync-server-url">
              نشانی سرور شبکه (خالی = سرور فعلی برنامه؛ یا مثلاً http://192.168.1.10:3000)
            </label>
            <input
              id="sync-server-url"
              type="url"
              dir="ltr"
              value={serverUrlInput}
              onChange={(e) => setServerUrlInput(e.target.value)}
              placeholder="پیش‌فرض: سرور میزبان فعلی"
              className="w-full h-10 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-3 text-sm text-left text-[#1C1917]"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="button"
              disabled={isPinging || !isOnline}
              onClick={() => void handlePingServer()}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] px-4 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] disabled:opacity-50 cursor-pointer whitespace-nowrap"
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
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 text-xs font-medium text-white hover:bg-[#172E6E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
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
          <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#1C1917] cursor-pointer">
            <input
              type="checkbox"
              checked={meta.autoNetworkSync}
              onChange={(e) => void onToggleAutoSync(e.target.checked)}
              className="h-4 w-4 accent-[#1E3A8A] rounded cursor-pointer"
            />
            <span>همگام‌سازی خودکار با سرور پس از تغییرات و ثبت پاسخ (در حالت آنلاین)</span>
          </label>
          <span className="text-xs text-[#78716C] tabular-nums">
            آخرین همگام‌سازی: {formatPersianDate(meta.lastSyncedAt)}
          </span>
        </div>

        {syncError && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
            {syncError}
          </div>
        )}

        {serverInfo && (
          <div className="rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] p-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[#44403C]">
            <div>
              <span>گره سرور: </span>
              <span className="font-mono font-semibold text-[#1C1917]">{serverInfo.serverNodeId}</span>
            </div>
            <div className="tabular-nums">
              سوالات فعال در سرور: <strong>{formatPersianNumber(serverInfo.activeQuestions)}</strong>
            </div>
            <div className="tabular-nums">
              آخرین بروزرسانی سرور: {formatPersianDate(serverInfo.lastUpdatedAt)}
            </div>
          </div>
        )}

        {syncReport && (
          <div className="rounded-lg border border-[#15803D]/30 bg-[#F0FDF4] px-4 py-3 text-xs text-[#14532D] flex flex-wrap items-center gap-3">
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
        <section className="rounded-xl border border-[#E5E0D5] bg-white p-6 space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#E5E0D5]">
            <Monitor className="w-5 h-5 text-[#1E3A8A]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[#1C1917]">
              وضعیت برنامه ویندوز (PWA)
            </h2>
          </div>

          {isInstalled ? (
            <div className="flex items-start gap-3 rounded-lg border border-[#15803D]/30 bg-[#F0FDF4] p-4 text-xs text-[#14532D] leading-relaxed">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                برنامه اکنون در حالت مستقل دسکتاپ (Standalone) اجرا می‌شود و برای استفاده آفلاین و سریع آماده است.
              </span>
            </div>
          ) : (
            <div className="space-y-4 text-sm text-[#44403C] leading-relaxed">
              <p>
                می‌توانید «دانانما» را به‌عنوان یک نرم‌افزار مستقل روی ویندوز ۱۱ یا ۱۰ نصب کنید تا بدون نوار مرورگر، با آیکون اختصاصی در منوی Start و دسترسی کامل آفلاین کار کند.
              </p>
              {isInstallable ? (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1E3A8A] text-xs font-medium text-white hover:bg-[#172E6E] cursor-pointer"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>نصب مستقیم روی ویندوز</span>
                </button>
              ) : (
                <ol className="list-decimal pr-5 space-y-1.5 text-xs text-[#57534E]">
                  <li>در مرورگر Edge یا Chrome روی دکمه نصب در نوار آدرس بالا کلیک کنید.</li>
                  <li>گزینه <strong>Install دانانما</strong> را تایید کنید تا میانبر دسکتاپ ساخته شود.</li>
                </ol>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-[#E5E0D5] grid grid-cols-3 gap-4 text-xs">
            <div>
              <p className="text-[#78716C]">تعداد سوالات</p>
              <p className="mt-1 text-lg font-bold text-[#1C1917] tabular-nums">
                {formatPersianNumber(questions.length)}
              </p>
            </div>
            <div>
              <p className="text-[#78716C]">کل نمایش‌ها</p>
              <p className="mt-1 text-lg font-bold text-[#1C1917] tabular-nums">
                {formatPersianNumber(totalExposures)}
              </p>
            </div>
            <div>
              <p className="text-[#78716C]">کل پاسخ‌ها</p>
              <p className="mt-1 text-lg font-bold text-[#1C1917] tabular-nums">
                {formatPersianNumber(meta.totalAnswered)}
              </p>
            </div>
          </div>
        </section>

        {/* Backup Export & Restore Panel */}
        <section className="rounded-xl border border-[#E5E0D5] bg-white p-6 space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#E5E0D5]">
            <Database className="w-5 h-5 text-[#1E3A8A]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[#1C1917]">
              خروجی و بازیابی دیتابیس دائمی
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-[#57534E]">
            تمام سوالات، امتیازات، تعداد دفعات نمایش هر سوال و سابقه پاسخ‌های قبلی شما در دیتابیس محلی IndexedDB ذخیره می‌شوند و در فرمت استاندارد قابل ارتقا (Schema v{formatPersianNumber(CURRENT_SCHEMA_VERSION)}) قابل خروجی گرفتن هستند.
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleDownloadJsonBackup()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1E3A8A] text-xs font-medium text-white hover:bg-[#172E6E] cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>دانلود بکاپ کامل (JSON)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#E5E0D5] bg-[#FBF9F5] text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>خروجی اکسل (CSV)</span>
            </button>
          </div>

          <div className="pt-5 border-t border-[#E5E0D5] space-y-3">
            <p className="text-xs font-semibold text-[#1C1917]">بازیابی از فایل بکاپ JSON</p>
            <div className="flex flex-wrap items-center gap-4 text-xs text-[#44403C]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restore-strategy"
                  checked={restoreStrategy === 'merge'}
                  onChange={() => setRestoreStrategy('merge')}
                  className="accent-[#1E3A8A]"
                />
                <span>ادغام هوشمند (حفظ داده‌های فعلی و افزودن موارد جدید)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restore-strategy"
                  checked={restoreStrategy === 'replace'}
                  onChange={() => setRestoreStrategy('replace')}
                  className="accent-[#1E3A8A]"
                />
                <span>جایگزینی کامل</span>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#E5E0D5] bg-white text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] cursor-pointer">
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
                  ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#14532D]'
                  : 'border-[#B91C1C]/30 bg-[#FEF2F2] text-[#991B1B]'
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
