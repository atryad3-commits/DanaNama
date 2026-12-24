import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  Loader2,
  Monitor,
  Network,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';
import {AppTheme, THEME_OPTIONS} from '../hooks/useTheme';
import {
  createServerBackup,
  deleteServerBackup,
  downloadServerBackupAuthenticated,
  fetchServerExportPayload,
  getRuntimeSyncToken,
  httpSyncTransport,
  listServerBackups,
  restoreServerBackup,
  setRuntimeSyncToken,
  SyncReport,
} from '../storage/networkSync';
import {
  CURRENT_SCHEMA_VERSION,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  LocalBackupSnapshot,
  ServerBackupSnapshotInfo,
  SyncNodeInfo,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {
  analyzeBackupPayload,
  BackupPreviewAnalysis,
  downloadTextFile,
  formatPersianDate,
  formatPersianNumber,
  parseImportedQuestionsText,
  questionsToCsv,
} from '../utils/importExport';
import {formatQuestionCode} from '../utils/questionCode';
import {CloudDatabasePanel} from './CloudDatabasePanel';

interface BackupSettingsViewProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  onExportBackup: () => Promise<KnowledgeBackupPayload>;
  onRestoreBackup: (
    payload: KnowledgeBackupPayload,
    strategy: 'merge' | 'replace'
  ) => Promise<{added: number; merged: number; total: number; safetySnapshotId?: string}>;
  onListLocalSnapshots: () => Promise<LocalBackupSnapshot[]>;
  onCreateLocalSnapshot: (
    label?: string,
    reason?: 'manual' | 'auto-pre-restore'
  ) => Promise<LocalBackupSnapshot>;
  onDeleteLocalSnapshot: (id: string) => Promise<void>;
  onRunNetworkSync: (customServerUrl?: string) => Promise<SyncReport>;
  onToggleAutoSync: (enabled: boolean) => Promise<void>;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ بایت';
  if (bytes < 1024) return `${formatPersianNumber(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${formatPersianNumber(Math.round((bytes / 1024) * 10) / 10)} کیلوبایت`;
  return `${formatPersianNumber(Math.round((bytes / (1024 * 1024)) * 100) / 100)} مگابایت`;
}

export const BackupSettingsView: React.FC<BackupSettingsViewProps> = ({
  questions,
  meta,
  theme,
  onChangeTheme,
  onExportBackup,
  onRestoreBackup,
  onListLocalSnapshots,
  onCreateLocalSnapshot,
  onDeleteLocalSnapshot,
  onRunNetworkSync,
  onToggleAutoSync,
}) => {
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [restoreStrategy, setRestoreStrategy] = useState<'merge' | 'replace'>('merge');
  const [statusMessage, setStatusMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(
    null
  );

  // Two-step restore preview state
  const [pendingRestore, setPendingRestore] = useState<{
    title: string;
    payload: KnowledgeBackupPayload;
    analysis: BackupPreviewAnalysis;
  } | null>(null);
  const [isApplyingRestore, setIsApplyingRestore] = useState(false);

  // Local IndexedDB snapshot manager state
  const [localSnapshots, setLocalSnapshots] = useState<LocalBackupSnapshot[]>([]);
  const [localSnapshotLabel, setLocalSnapshotLabel] = useState('');
  const [isLoadingLocalSnaps, setIsLoadingLocalSnaps] = useState(false);
  const [isCreatingLocalSnap, setIsCreatingLocalSnap] = useState(false);

  // Network sync & server backup state
  const [serverUrlInput, setServerUrlInput] = useState(meta.networkSyncUrl || '');
  const [syncTokenInput, setSyncTokenInput] = useState(() => getRuntimeSyncToken());
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPinging, setIsPinging] = useState(false);
  const [serverInfo, setServerInfo] = useState<SyncNodeInfo | null>(null);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [serverBackups, setServerBackups] = useState<ServerBackupSnapshotInfo[]>([]);
  const [serverBackupLabel, setServerBackupLabel] = useState('');
  const [isLoadingServerBackups, setIsLoadingServerBackups] = useState(false);
  const [isCreatingServerBackup, setIsCreatingServerBackup] = useState(false);
  const [confirmServerRestoreId, setConfirmServerRestoreId] = useState<string | null>(null);
  const [serverBackupNotice, setServerBackupNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const totalExposures = questions.reduce((sum, q) => sum + q.shownCount, 0);
  const nextCodePreview = formatQuestionCode(meta.nextQuestionNumber || 1);

  const refreshLocalSnapshots = useCallback(async () => {
    setIsLoadingLocalSnaps(true);
    try {
      const list = await onListLocalSnapshots();
      setLocalSnapshots(list);
    } catch {
      // Ignore transient read error
    } finally {
      setIsLoadingLocalSnaps(false);
    }
  }, [onListLocalSnapshots]);

  const refreshServerBackups = useCallback(async () => {
    if (!isOnline) return;
    setIsLoadingServerBackups(true);
    try {
      const list = await listServerBackups(serverUrlInput);
      setServerBackups(list);
    } catch {
      // Silent until user explicitly checks
    } finally {
      setIsLoadingServerBackups(false);
    }
  }, [isOnline, serverUrlInput]);

  useEffect(() => {
    void refreshLocalSnapshots();
  }, [refreshLocalSnapshots]);

  useEffect(() => {
    if (isOnline) {
      void refreshServerBackups();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const stageRestorePreview = (title: string, payload: KnowledgeBackupPayload) => {
    const analysis = analyzeBackupPayload(payload, questions);
    setPendingRestore({title, payload, analysis});
    setStatusMessage(null);
  };

  const handlePingServer = async () => {
    setIsPinging(true);
    setSyncError(null);
    try {
      const info = await httpSyncTransport.ping(serverUrlInput);
      setServerInfo(info);
      void refreshServerBackups();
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
      void refreshServerBackups();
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
      JSON.stringify(payload),
      'application/json;charset=utf-8'
    );
    setStatusMessage({
      type: 'ok',
      text: 'فایل پشتیبان کامل (شامل کد اختصاصی سوالات، تعداد نمایش، سابقه پاسخ‌ها و کد کنترلی یکپارچگی) آماده دانلود شد.',
    });
  };

  const handleDownloadCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = questionsToCsv(questions);
    downloadTextFile(`dananama-questions-${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    setStatusMessage({
      type: 'ok',
      text: 'خروجی CSV اکسل (شامل ستون کد اختصاصی سوالات) دانلود شد.',
    });
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMessage(null);
    try {
      const text = await file.text();
      const parsed = parseImportedQuestionsText(text, file.name);
      if (!parsed.isBackupPayload || !parsed.backupPayload) {
        setStatusMessage({
          type: 'err',
          text: 'این فایل فرمت پشتیبان کامل دانانما یا سرور را ندارد. برای افزودن فایل سوالات ساده از بخش «ارتقای بانک» استفاده کنید.',
        });
        return;
      }
      stageRestorePreview(`فایل آپلودشده: ${file.name}`, parsed.backupPayload);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در خواندن فایل پشتیبان.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setIsApplyingRestore(true);
    setStatusMessage(null);
    try {
      const res = await onRestoreBackup(pendingRestore.payload, restoreStrategy);
      const safetyNote = res.safetySnapshotId
        ? ' (یک نسخه پشتیبان ایمنی خودکار پیش از جایگزینی ذخیره شد.)'
        : '';
      setStatusMessage({
        type: 'ok',
        text: `بازیابی انجام شد: ${formatPersianNumber(res.added)} سوال جدید و ${formatPersianNumber(res.merged)} سوال ادغام‌شده — مجموع فعال: ${formatPersianNumber(res.total)}${safetyNote}`,
      });
      setPendingRestore(null);
      await refreshLocalSnapshots();
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در بازیابی دیتابیس.',
      });
    } finally {
      setIsApplyingRestore(false);
    }
  };

  const handleCreateLocalSnap = async () => {
    setIsCreatingLocalSnap(true);
    setStatusMessage(null);
    try {
      const snap = await onCreateLocalSnapshot(localSnapshotLabel.trim() || undefined, 'manual');
      setLocalSnapshotLabel('');
      await refreshLocalSnapshots();
      setStatusMessage({
        type: 'ok',
        text: `نقطه بازیابی محلی «${snap.label}» با ${formatPersianNumber(snap.activeQuestions)} سوال فعال ذخیره شد.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ایجاد نقطه بازیابی محلی.',
      });
    } finally {
      setIsCreatingLocalSnap(false);
    }
  };

  const handleDeleteLocalSnap = async (id: string) => {
    try {
      await onDeleteLocalSnapshot(id);
      await refreshLocalSnapshots();
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در حذف نقطه بازیابی محلی.',
      });
    }
  };

  const handleCreateServerSnap = async () => {
    if (!isOnline) return;
    setIsCreatingServerBackup(true);
    setServerBackupNotice(null);
    try {
      const snap = await createServerBackup(
        serverBackupLabel.trim() || undefined,
        serverUrlInput
      );
      setServerBackupLabel('');
      await refreshServerBackups();
      setServerBackupNotice({
        type: 'ok',
        text: `پشتیبان سرور «${snap.label}» با ${formatPersianNumber(snap.activeQuestions)} سوال فعال ثبت شد.`,
      });
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ثبت پشتیبان سرور.',
      });
    } finally {
      setIsCreatingServerBackup(false);
    }
  };

  const handleRestoreServerSnap = async (id: string) => {
    setServerBackupNotice(null);
    try {
      const res = await restoreServerBackup(id, serverUrlInput);
      setConfirmServerRestoreId(null);
      await refreshServerBackups();
      const info = await httpSyncTransport.ping(serverUrlInput).catch(() => null);
      if (info) setServerInfo(info);
      setServerBackupNotice({
        type: 'ok',
        text: `سرور با موفقیت به نسخه «${res.restored.label}» بازیابی شد (${formatPersianNumber(res.activeQuestions)} سوال فعال؛ یک بکاپ ایمنی خودکار هم روی سرور ساخته شد). برای دریافت در دستگاه فعلی، دکمه «همگام‌سازی دوطرفه» را بزنید.`,
      });
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در بازیابی نسخه سرور.',
      });
    }
  };

  const handleDeleteServerSnap = async (id: string) => {
    setServerBackupNotice(null);
    try {
      await deleteServerBackup(id, serverUrlInput);
      await refreshServerBackups();
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در حذف نسخه سرور.',
      });
    }
  };

  const handleLoadServerIntoPreview = async () => {
    setServerBackupNotice(null);
    try {
      const payload = await fetchServerExportPayload(serverUrlInput);
      stageRestorePreview('آخرین وضعیت کامل دیتابیس سرور', payload);
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در دریافت خروجی کامل سرور.',
      });
    }
  };

  const handleLoadServerSnapshotIntoPreview = async (snap: ServerBackupSnapshotInfo) => {
    setServerBackupNotice(null);
    try {
      const {filename, content} = await downloadServerBackupAuthenticated(snap.id, serverUrlInput);
      const parsed = parseImportedQuestionsText(content, filename);
      if (!parsed.isBackupPayload || !parsed.backupPayload) {
        throw new Error('فرمت فایل پشتیبان سرور معتبر نیست.');
      }
      stageRestorePreview(`پشتیبان سرور: ${snap.label}`, parsed.backupPayload);
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در بارگذاری پیش‌نمایش پشتیبان سرور.',
      });
    }
  };

  const handleDownloadServerSnap = async (snap: ServerBackupSnapshotInfo) => {
    setServerBackupNotice(null);
    try {
      const {filename, content} = await downloadServerBackupAuthenticated(snap.id, serverUrlInput);
      downloadTextFile(filename, content, 'application/json;charset=utf-8');
    } catch (err) {
      setServerBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در دانلود پشتیبان سرور.',
      });
    }
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 py-8 space-y-8">
      <div className="pb-4 border-b border-[var(--border-hairline)]">
        <h1 className="font-serif text-2xl font-bold text-[var(--text-primary)]">
          ظاهر، شبکه، همگام‌سازی و پشتیبان‌گیری
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          شخصی‌سازی تم ظاهری، همگام‌سازی دوطرفه شبکه و مدیریت پشتیبان محلی و سروری با پیش‌نمایش و بررسی یکپارچگی (Schema v
          {formatPersianNumber(CURRENT_SCHEMA_VERSION)})
        </p>
      </div>

      {/* Cloud Normalized Database (Firebase Firestore) */}
      <CloudDatabasePanel
        questions={questions}
        meta={meta}
        onImportCloudQuestions={async (payload) => {
          await onRestoreBackup(payload, 'merge');
        }}
      />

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

      {/* Restore Preview & Confirmation Card (Two-step safe restore) */}
      {pendingRestore && (
        <section
          aria-label="پیش‌نمایش و تایید بازیابی دیتابیس"
          className="rounded-xl border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-lg"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
            <div className="space-y-1">
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>پیش‌نمایش پیش از بازیابی دیتابیس</span>
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">{pendingRestore.title}</p>
            </div>
            <button
              type="button"
              disabled={isApplyingRestore}
              onClick={() => setPendingRestore(null)}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              aria-label="بستن پیش‌نمایش بازیابی"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">نسخه اسکیما</span>
              <strong className="mt-1 block font-mono text-sm text-[var(--text-primary)]">
                v{pendingRestore.analysis.schemaVersion}
              </strong>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">سوالات فعال</span>
              <strong className="mt-1 block text-sm text-[var(--text-primary)] tabular-nums">
                {formatPersianNumber(pendingRestore.analysis.activeQuestions)}
              </strong>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">جدید / ادغام</span>
              <strong className="mt-1 block text-sm text-[var(--text-primary)] tabular-nums">
                {formatPersianNumber(pendingRestore.analysis.newCount)} /{' '}
                {formatPersianNumber(pendingRestore.analysis.mergeCount)}
              </strong>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">حذف‌شده / رسانه</span>
              <strong className="mt-1 block text-sm text-[var(--text-primary)] tabular-nums">
                {formatPersianNumber(pendingRestore.analysis.deletedQuestions)} /{' '}
                {formatPersianNumber(pendingRestore.analysis.mediaCount)}
              </strong>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">بازه کدها</span>
              <strong dir="ltr" className="mt-1 block font-mono text-xs text-[var(--text-primary)] truncate">
                {pendingRestore.analysis.codeRange
                  ? `${pendingRestore.analysis.codeRange.min} – ${pendingRestore.analysis.codeRange.max}`
                  : '—'}
              </strong>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
              <span className="text-[var(--text-muted)] block">سلامت فایل</span>
              <strong
                className={`mt-1 block text-xs font-semibold ${
                  pendingRestore.analysis.checksumStatus === 'valid'
                    ? 'text-[var(--success-ink)]'
                    : pendingRestore.analysis.checksumStatus === 'mismatch'
                      ? 'text-[var(--danger-ink)]'
                      : 'text-[var(--warning-text)]'
                }`}
              >
                {pendingRestore.analysis.checksumStatus === 'valid'
                  ? 'کد کنترلی معتبر'
                  : pendingRestore.analysis.checksumStatus === 'mismatch'
                    ? 'عدم تطابق کد کنترلی'
                    : 'فاقد کد کنترلی'}
              </strong>
            </div>
          </div>

          <p className="text-xs text-[var(--text-muted)] tabular-nums">
            تاریخ پشتیبان: {formatPersianDate(pendingRestore.analysis.exportedAt)} · منبع:{' '}
            {pendingRestore.analysis.source === 'server'
              ? 'سرور شبکه'
              : pendingRestore.analysis.source === 'snapshot'
                ? 'نقطه بازیابی (Snapshot)'
                : 'دستگاه کاربر'}{' '}
            · گره مبدا:{' '}
            <span className="font-mono text-[var(--text-primary)]">
              {pendingRestore.analysis.deviceId}
            </span>
            {(pendingRestore.analysis.profileCount > 0 ||
              pendingRestore.analysis.profileHistoryCount > 0 ||
              pendingRestore.analysis.examSessionCount > 0) && (
              <>
                {' '}
                · پروفایل‌ها: {formatPersianNumber(pendingRestore.analysis.profileCount)} · سوابق
                پروفایل: {formatPersianNumber(pendingRestore.analysis.profileHistoryCount)}
                {pendingRestore.analysis.examSessionCount > 0
                  ? ` · کارنامه آزمون‌ها: ${formatPersianNumber(pendingRestore.analysis.examSessionCount)}`
                  : ''}
              </>
            )}
          </p>

          {pendingRestore.analysis.warnings.length > 0 && (
            <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] p-3.5 space-y-1 text-xs text-[var(--warning-text)]">
              {pendingRestore.analysis.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-primary)]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="preview-restore-strategy"
                  checked={restoreStrategy === 'merge'}
                  onChange={() => setRestoreStrategy('merge')}
                  className="accent-[var(--accent)]"
                />
                <span>ادغام هوشمند (حفظ داده‌های فعلی)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="preview-restore-strategy"
                  checked={restoreStrategy === 'replace'}
                  onChange={() => setRestoreStrategy('replace')}
                  className="accent-[var(--accent)]"
                />
                <span>جایگزینی کامل (ذخیره بکاپ ایمنی خودکار پیش از پاک‌سازی)</span>
              </label>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={isApplyingRestore}
                onClick={() => setPendingRestore(null)}
                className="px-4 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={isApplyingRestore || pendingRestore.analysis.totalQuestions === 0}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                {isApplyingRestore ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                )}
                <span>تایید و بازیابی نهایی</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {statusMessage && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            statusMessage.type === 'ok'
              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
              : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="بستن پیام"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
          تمامی رکوردها دارای کد اختصاصی یکتا (مانند <span dir="ltr" className="font-mono">DN-0001</span>)، شماره بازبینی و زمان آخرین ویرایش هستند. با همگام‌سازی دوطرفه، سوالات و سوابق پاسخ بدون تداخل میان چند رایانه همگام می‌شوند.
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

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-6">
            <label
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              htmlFor="sync-api-token"
            >
              توکن امنیتی شبکه (اختیاری — فقط در حافظه این نشست نگهداری می‌شود)
            </label>
            <input
              id="sync-api-token"
              type="password"
              autoComplete="off"
              dir="ltr"
              value={syncTokenInput}
              onChange={(e) => {
                const next = e.target.value;
                setSyncTokenInput(next);
                setRuntimeSyncToken(next);
              }}
              placeholder="در صورت تنظیم روی سرور وارد کنید"
              className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
          <p className="md:col-span-6 text-[11px] leading-relaxed text-[var(--text-muted)] pb-2">
            این کلید در حافظه مرورگر ذخیره دائمی نمی‌شود و با بستن صفحه پاک خواهد شد.
          </p>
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
              {syncReport.chunksSent > 1
                ? ` · بسته‌های ارسالی: ${formatPersianNumber(syncReport.chunksSent)}`
                : ''}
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
                می‌توانید «دانانما» را به‌عنوان یک نرم‌افزار مستقل روی ویندوز ۱۱ یا ۱۰ نصب کنید تا بدون نوار مرورگر و با دسترسی کامل آفلاین کار کند.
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

          <div className="pt-4 border-t border-[var(--border-hairline)] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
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
            <div>
              <p className="text-[var(--text-muted)]">کد بعدی</p>
              <p dir="ltr" className="mt-1 text-sm font-mono font-bold text-[var(--accent-ink)] text-right">
                {nextCodePreview}
              </p>
            </div>
          </div>
        </section>

        {/* File Export & Import Restore Panel */}
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[var(--border-hairline)]">
            <Database className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              پشتیبان‌گیری فایل و بازیابی امن
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            تمام سوالات، کدهای اختصاصی، امتیازات، تعداد دفعات نمایش و سابقه پاسخ‌ها با کد کنترلی یکپارچگی در فرمت JSON استاندارد (Schema v
            {formatPersianNumber(CURRENT_SCHEMA_VERSION)}) ذخیره می‌شوند. پیش از اعمال هر بازیابی، پیش‌نمایش و گزارش سلامت فایل نمایش داده می‌شود.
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
              بازیابی از فایل بکاپ JSON (یا فایل خروجی سرور)
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer">
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>انتخاب فایل بکاپ و نمایش پیش‌نمایش</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleSelectRestoreFile}
                className="sr-only"
              />
            </label>
          </div>
        </section>
      </div>

      {/* Local IndexedDB Snapshots Manager */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <div>
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
                نقاط بازیابی محلی (در مرورگر / دسکتاپ)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                ذخیره سریع تا ۶ نسخه بازیابی داخل دیتابیس محلی IndexedDB (بکاپ ایمنی خودکار پیش از جایگزینی کامل)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={localSnapshotLabel}
              onChange={(e) => setLocalSnapshotLabel(e.target.value)}
              placeholder="برچسب اختیاری (مثلاً پیش از ورود فایل)"
              className="h-9 w-56 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              disabled={isCreatingLocalSnap}
              onClick={() => void handleCreateLocalSnap()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {isCreatingLocalSnap ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>ثبت نقطه بازیابی محلی</span>
            </button>
          </div>
        </div>

        {isLoadingLocalSnaps ? (
          <div className="py-4 text-xs text-[var(--text-muted)] flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>در حال بارگذاری نقاط بازیابی...</span>
          </div>
        ) : localSnapshots.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            هنوز نقطه بازیابی محلی ذخیره نشده است. با دکمه بالا می‌توانید در هر لحظه یک نسخه سریع تهیه کنید.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] overflow-hidden">
            {localSnapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-3.5 bg-[var(--bg-input)] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{snap.label}</span>
                    {snap.reason === 'auto-pre-restore' && (
                      <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--warning-text)]">
                        خودکار ایمنی
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatPersianDate(snap.createdAt)} ·{' '}
                    {formatPersianNumber(snap.activeQuestions)} سوال فعال ({formatByteSize(snap.sizeBytes)})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stageRestorePreview(`نقطه بازیابی محلی: ${snap.label}`, snap.payload)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent-ink)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>پیش‌نمایش و بازیابی</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        `dananama-snapshot-${snap.createdAt.slice(0, 10)}.json`,
                        JSON.stringify(snap.payload),
                        'application/json;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>دانلود</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteLocalSnap(snap.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--danger-text)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    aria-label="حذف نقطه بازیابی محلی"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Server-side Snapshot Backups Panel */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <Server className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
            <div>
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
                پشتیبان‌های ذخیره‌شده روی سرور شبکه
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                ساخت، دانلود و بازیابی نسخه‌های پشتیبان سمت سرور در مسیر امن <span dir="ltr" className="font-mono">data/backups</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => void handleLoadServerIntoPreview()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              <span>بارگذاری آخرین نسخه سرور در پیش‌نمایش</span>
            </button>
            <button
              type="button"
              disabled={!isOnline || isLoadingServerBackups}
              onClick={() => void refreshServerBackups()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
              aria-label="بروزرسانی فهرست پشتیبان‌های سرور"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingServerBackups ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={serverBackupLabel}
            onChange={(e) => setServerBackupLabel(e.target.value)}
            placeholder="نام پشتیبان سرور (مثلاً بکاپ هفتگی)"
            className="h-9 w-64 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            disabled={!isOnline || isCreatingServerBackup}
            onClick={() => void handleCreateServerSnap()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {isCreatingServerBackup ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>ساخت پشتیبان جدید روی سرور</span>
          </button>
        </div>

        {serverBackupNotice && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs ${
              serverBackupNotice.type === 'ok'
                ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
            }`}
          >
            {serverBackupNotice.text}
          </div>
        )}

        {!isOnline ? (
          <p className="text-xs text-[var(--warning-text)]">
            برای مدیریت پشتیبان‌های سرور باید به شبکه یا سرور متصل باشید.
          </p>
        ) : serverBackups.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            هنوز نسخه پشتیبانی روی سرور ثبت نشده است.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] overflow-hidden">
            {serverBackups.map((snap) => (
              <div
                key={snap.id}
                className="p-3.5 bg-[var(--bg-input)] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{snap.label}</span>
                    {snap.reason === 'auto-pre-restore' && (
                      <span className="rounded border border-[var(--warning-border)] bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--warning-text)]">
                        خودکار ایمنی
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatPersianDate(snap.createdAt)} ·{' '}
                    {formatPersianNumber(snap.activeQuestions)} سوال فعال ({formatByteSize(snap.sizeBytes)})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLoadServerSnapshotIntoPreview(snap)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent-ink)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>پیش‌نمایش روی دستگاه</span>
                  </button>

                  {confirmServerRestoreId === snap.id ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRestoreServerSnap(snap.id)}
                        className="px-2.5 py-1.5 rounded-md bg-[var(--accent)] text-white font-semibold cursor-pointer"
                      >
                        تایید بازیابی سرور
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmServerRestoreId(null)}
                        className="px-2 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                      >
                        لغو
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmServerRestoreId(snap.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>بازیابی سرور</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDownloadServerSnap(snap)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>دانلود</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteServerSnap(snap.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--danger-text)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    aria-label="حذف پشتیبان سرور"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
