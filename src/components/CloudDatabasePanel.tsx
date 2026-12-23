import React, {useEffect, useState} from 'react';
import {onAuthStateChanged, type User} from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Database,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import {
  auth,
  getFirebaseProjectInfo,
  signInWithGoogleAccount,
  signOutFirebaseAccount,
  testFirestoreConnection,
} from '../db/firebase';
import {
  CloudSyncStatsSummary,
  fetchCloudWorkspaceSummary,
  pullCloudBankPaginated,
  syncLocalBankToFirestore,
} from '../storage/firestoreCloudSync';
import {
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';

interface CloudDatabasePanelProps {
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
  onImportCloudQuestions: (payload: KnowledgeBackupPayload) => Promise<void>;
}

export const CloudDatabasePanel: React.FC<CloudDatabasePanelProps> = ({
  questions,
  meta,
  onImportCloudQuestions,
}) => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [summary, setSummary] = useState<CloudSyncStatsSummary | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [isSyncBusy, setIsSyncBusy] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [notice, setNotice] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const projectInfo = getFirebaseProjectInfo();

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setSummary(null);
      }
    });
    return unsub;
  }, []);

  const refreshSummary = async () => {
    if (!auth.currentUser) return;
    setIsLoadingSummary(true);
    try {
      const res = await fetchCloudWorkspaceSummary();
      setSummary(res);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در خواندن آمار دیتابیس ابری.',
      });
    } finally {
      setIsLoadingSummary(false);
    }
  };

  useEffect(() => {
    if (authReady && user) {
      void refreshSummary();
    }
  }, [authReady, user?.uid]);

  const handleSignIn = async () => {
    setIsAuthBusy(true);
    setNotice(null);
    try {
      await signInWithGoogleAccount();
      setNotice({type: 'ok', text: 'با موفقیت وارد حساب ابری گوگل شدید.'});
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'ورود به حساب گوگل انجام نشد.',
      });
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setIsAuthBusy(true);
    setNotice(null);
    try {
      await signOutFirebaseAccount();
      setSummary(null);
      setNotice({type: 'ok', text: 'از حساب ابری خارج شدید.'});
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handlePushToCloud = async () => {
    if (!user) return;
    setIsSyncBusy(true);
    setNotice(null);
    setProgressText('آماده‌سازی ارسال دسته‌ای سوالات...');
    try {
      const report = await syncLocalBankToFirestore(
        questions,
        meta,
        (done, total, label) => {
          setProgressText(
            `${label}: ${formatPersianNumber(done)} از ${formatPersianNumber(total)}`
          );
        }
      );
      await refreshSummary();
      setNotice({
        type: 'ok',
        text: `انتقال به دیتابیس ابری انجام شد: ${formatPersianNumber(report.uploadedQuestions)} سوال نرمال‌شده، ${formatPersianNumber(report.updatedCategories)} خلاصه دسته‌بندی و یک مانیفست یکپارچگی ثبت شد (${formatPersianNumber(report.durationMs)} میلی‌ثانیه).`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ارسال اطلاعات به دیتابیس ابری.',
      });
    } finally {
      setIsSyncBusy(false);
      setProgressText(null);
    }
  };

  const handlePullFromCloud = async () => {
    if (!user) return;
    setIsSyncBusy(true);
    setNotice(null);
    setProgressText('در حال دریافت صفحه‌بندی‌شده از دیتابیس ابری...');
    try {
      const report = await pullCloudBankPaginated((fetched) => {
        setProgressText(`دریافت‌شده از ابر: ${formatPersianNumber(fetched)} سوال...`);
      });
      const payload: KnowledgeBackupPayload = {
        schemaVersion: meta.schemaVersion,
        exportedAt: new Date().toISOString(),
        appName: 'دانانما',
        source: 'server',
        meta: {
          ...meta,
          lastSyncedAt: new Date().toISOString(),
        },
        questions: report.questions,
      };
      await onImportCloudQuestions(payload);
      setNotice({
        type: 'ok',
        text: `دریافت و ادغام ${formatPersianNumber(report.questions.length)} سوال در ${formatPersianNumber(report.pagesFetched)} صفحه با موفقیت انجام شد (${formatPersianNumber(report.durationMs)} میلی‌ثانیه).`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در دریافت اطلاعات از دیتابیس ابری.',
      });
    } finally {
      setIsSyncBusy(false);
      setProgressText(null);
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>دیتابیس ابری نرمال‌شده (Firestore)</span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-6">
            مدل ذخیره‌سازی چندلایه با کالکشن‌های مجزای سوالات، تاریخچه پاسخ‌ها، گزارش ویرایش‌ها، آمار از پیش محاسبه‌شده دسته‌ها، کش آفلاین چندتب و صفحه‌بندی نشانه‌گری برای مقیاس بزرگ.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!authReady ? (
            <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" aria-hidden="true" />
          ) : user ? (
            <button
              type="button"
              disabled={isAuthBusy}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>خروج</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isAuthBusy}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap cursor-pointer"
            >
              {isAuthBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>ورود با گوگل</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet Architecture Metadata */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-hairline)] pt-3">
        <span className="inline-flex items-center gap-1">
          <Database className="w-3 h-3" aria-hidden="true" />
          <span>پروژه ابری:</span>
          <span dir="ltr" className="font-mono text-[var(--text-secondary)]">
            {projectInfo.projectId}
          </span>
        </span>
        <span aria-hidden="true">·</span>
        <span>کش آفلاین پایدار فعال</span>
        {user && (
          <>
            <span aria-hidden="true">·</span>
            <span dir="ltr" className="text-[var(--text-secondary)]">
              {user.email || user.displayName}
            </span>
          </>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
            notice.type === 'ok'
              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-ink)]'
              : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
          }`}
        >
          {notice.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
          <span>{notice.text}</span>
        </div>
      )}

      {progressText && (
        <div className="flex items-center gap-2 text-xs text-[var(--accent-ink)] bg-[var(--accent-soft)] rounded-lg px-3.5 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{progressText}</span>
        </div>
      )}

      {user ? (
        <div className="space-y-4">
          {/* Cloud KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3">
              <p className="text-[var(--text-muted)]">کل سوالات ابری</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {isLoadingSummary ? '—' : formatPersianNumber(summary?.totalQuestions ?? 0)}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3">
              <p className="text-[var(--text-muted)]">سوالات فعال</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {isLoadingSummary ? '—' : formatPersianNumber(summary?.activeQuestions ?? 0)}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3">
              <p className="text-[var(--text-muted)]">خلاصه دسته‌بندی‌ها</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {isLoadingSummary ? '—' : formatPersianNumber(summary?.categoryCount ?? 0)}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3">
              <p className="text-[var(--text-muted)]">شمارنده کد بعدی</p>
              <p className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--text-primary)]" dir="ltr">
                {isLoadingSummary ? '—' : `DN-${String(summary?.nextQuestionNumber ?? 1).padStart(4, '0')}`}
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isSyncBusy}
              onClick={() => void handlePushToCloud()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ارسال / ارتقای بانک محلی به ابر</span>
            </button>

            <button
              type="button"
              disabled={isSyncBusy}
              onClick={() => void handlePullFromCloud()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <CloudDownload className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
              <span>دریافت صفحه‌بندی‌شده از ابر</span>
            </button>

            <button
              type="button"
              disabled={isLoadingSummary || isSyncBusy}
              onClick={() => void refreshSummary()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingSummary ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>بروزرسانی آمار</span>
            </button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">
          برای انتقال امن بانک سوالات به دیتابیس ابری، همگام‌سازی بین دستگاه‌ها و فعال‌سازی ساختار کالکشن‌های نرمال‌شده، ابتدا با حساب گوگل خود وارد شوید.
        </p>
      )}
    </section>
  );
};
