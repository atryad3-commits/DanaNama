import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileUp,
  Globe,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Square,
  Zap,
} from 'lucide-react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import {
  CurationMethod,
  DifficultyLevel,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionMedia,
  QuestionOrigin,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {DIFFICULTY_LEVELS, getDifficultyMeta} from '../utils/difficulty';
import {
  downloadTextFile,
  formatPersianDate,
  formatPersianNumber,
  parseImportedQuestionsText,
  sanitizeHttpUrl,
} from '../utils/importExport';
import {sanitizeQuestionMedia} from '../utils/media';
import {DifficultyBadge} from './DifficultyBadge';
import {QuestionMediaEditor} from './QuestionMediaEditor';

interface CurationCallResult {
  added: KnowledgeQuestion[];
  skippedDuplicates: number;
  groundingSources: Array<{title: string; uri: string}>;
  usedMethods?: string[];
  quotaHit?: boolean;
  duplicatesFilteredOnServer?: number;
}

interface CuratorHubProps {
  meta: UserKnowledgeMeta;
  questions: KnowledgeQuestion[];
  totalQuestions: number;
  onCurateFromWeb: (params: {
    method: CurationMethod;
    category: QuestionCategory | 'ALL';
    difficulty: DifficultyLevel | 'ALL';
    topic?: string;
    count: number;
    preferDirectWiki?: boolean;
    preferPersianOnly?: boolean;
    extraExcludeHashes?: string[];
    signal?: AbortSignal;
  }) => Promise<CurationCallResult>;
  onAddManualQuestions: (
    inputs: NewQuestionInput[]
  ) => Promise<{added: KnowledgeQuestion[]; skippedDuplicates: number}>;
  onToggleAutoCurate: (enabled: boolean) => Promise<void>;
}

type CuratorTab = 'web' | 'bulk' | 'manual' | 'import';

const METHOD_OPTIONS: Array<{value: CurationMethod; label: string; hint: string}> = [
  {
    value: CurationMethod.TurboBulk,
    label: 'توربو ترکیبی هم‌زمان (سریع‌ترین و متنوع‌ترین)',
    hint: 'به‌صورت هم‌زمان از Gemini 3.5 Flash Lite، Gemini 4 Hydrogen + جستجوی وب و ویکی‌پدیا فارسی سوال می‌سازد و تکراری‌ها را در سرور حذف می‌کند.',
  },
  {
    value: CurationMethod.MultiModelAuto,
    label: 'هوشمند چندمدلی و چندمنبعی',
    hint: 'مدل‌های رایگان Gemini 3.5 Flash Lite و Gemini 4 Hydrogen را همراه با ویکی‌پدیا فارسی به‌طور خودکار جابه‌جا می‌کند.',
  },
  {
    value: CurationMethod.WikipediaFa,
    label: 'ویکی‌پدیا فارسی زنده (رایگان و بدون محدودیت سهمیه)',
    hint: 'مقالات واقعی ویکی‌پدیا فارسی را به‌صورت موازی واکشی و به سوال چهارگزینه‌ای دسته‌بندی‌شده تبدیل می‌کند.',
  },
  {
    value: CurationMethod.GlobalTrivia,
    label: 'بانک جهانی Open Trivia & Trivia API',
    hint: 'سوالات دسته‌بندی‌شده بر اساس موضوع و سختی را از دو پایگاه آزاد جهانی دریافت و به فارسی ترجمه می‌کند.',
  },
  {
    value: CurationMethod.GeminiFlashLite,
    label: 'مدل رایگان Gemini 3.5 Flash Lite',
    hint: 'مدل سبک و سریع با سهمیه رایگان مجزا و ساختاردهی دقیق دسته‌بندی و سختی.',
  },
  {
    value: CurationMethod.GeminiHydrogenSearch,
    label: 'مدل رایگان Gemini 4 Hydrogen + جستجوی وب',
    hint: 'جستجوی مستقیم در وب و استخراج سوالات مستند همراه با لینک منبع.',
  },
];

const BULK_TARGETS = [20, 50, 100, 200] as const;

function formatElapsedTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${formatPersianNumber(s)} ثانیه`;
  return `${formatPersianNumber(m)} دقیقه و ${formatPersianNumber(s)} ثانیه`;
}

export const CuratorHub: React.FC<CuratorHubProps> = ({
  meta,
  questions,
  totalQuestions,
  onCurateFromWeb,
  onAddManualQuestions,
  onToggleAutoCurate,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<CuratorTab>('web');
  const [bannerLoadError, setBannerLoadError] = useState(false);

  // Single-batch web curation state
  const [curationMethod, setCurationMethod] = useState<CurationMethod>(
    CurationMethod.TurboBulk
  );
  const [webCategory, setWebCategory] = useState<QuestionCategory | 'ALL'>('ALL');
  const [webDifficulty, setWebDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [webTopic, setWebTopic] = useState('');
  const [webCount, setWebCount] = useState<number>(10);
  const [isCurating, setIsCurating] = useState(false);
  const [curateError, setCurateError] = useState<string | null>(null);
  const [curateResult, setCurateResult] = useState<CurationCallResult | null>(null);

  // Rapid bulk multi-wave builder state
  const [bulkTarget, setBulkTarget] = useState<number>(50);
  const [bulkCategoryMode, setBulkCategoryMode] = useState<'BALANCED' | QuestionCategory>('BALANCED');
  const [bulkDifficulty, setBulkDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [bulkStrategy, setBulkStrategy] = useState<
    CurationMethod.TurboBulk | CurationMethod.WikipediaFa | CurationMethod.MultiModelAuto
  >(CurationMethod.TurboBulk);
  const [bulkTopic, setBulkTopic] = useState('');
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const [bulkAddedList, setBulkAddedList] = useState<KnowledgeQuestion[]>([]);
  const [bulkAddedCount, setBulkAddedCount] = useState(0);
  const [bulkSkippedCount, setBulkSkippedCount] = useState(0);
  const [bulkWavesDone, setBulkWavesDone] = useState(0);
  const [bulkElapsedSec, setBulkElapsedSec] = useState(0);
  const [bulkStatusText, setBulkStatusText] = useState<string | null>(null);
  const [bulkQuotaNotice, setBulkQuotaNotice] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const bulkAbortRef = useRef<AbortController | null>(null);
  const bulkCancelledRef = useRef(false);

  useEffect(() => {
    if (!isBulkRunning) return;
    const id = window.setInterval(() => {
      setBulkElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isBulkRunning]);

  useEffect(() => {
    return () => {
      bulkCancelledRef.current = true;
      bulkAbortRef.current?.abort();
    };
  }, []);

  const categoryCounts = useMemo(() => {
    const map = new Map<QuestionCategory, number>();
    for (const cat of Object.values(QuestionCategory)) {
      map.set(cat, 0);
    }
    for (const q of questions) {
      map.set(q.category, (map.get(q.category) ?? 0) + 1);
    }
    return map;
  }, [questions]);

  // Manual entry state
  const [mCategory, setMCategory] = useState<QuestionCategory>(QuestionCategory.ScienceTech);
  const [mDifficulty, setMDifficulty] = useState<DifficultyLevel>(DifficultyLevel.Level5);
  const [mQuestionText, setMQuestionText] = useState('');
  const [mOptions, setMOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [mCorrectIndex, setMCorrectIndex] = useState<number>(0);
  const [mExplanation, setMExplanation] = useState('');
  const [mSourceName, setMSourceName] = useState('');
  const [mSourceUrl, setMSourceUrl] = useState('');
  const [mMedia, setMMedia] = useState<QuestionMedia | undefined>(undefined);
  const [manualMessage, setManualMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // File import state
  const [importMessage, setImportMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const selectedMethodInfo = METHOD_OPTIONS.find((m) => m.value === curationMethod);

  const handleRunWebCurate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setCurateError('برای گردآوری خودکار از منابع آنلاین باید به اینترنت متصل باشید.');
      return;
    }
    setIsCurating(true);
    setCurateError(null);
    setCurateResult(null);
    try {
      const res = await onCurateFromWeb({
        method: curationMethod,
        category: webCategory,
        difficulty: webDifficulty,
        topic: webTopic.trim() || undefined,
        count: webCount,
      });
      setCurateResult(res);
    } catch (err) {
      setCurateError(
        err instanceof Error ? err.message : 'خطا در برقراری ارتباط با سرویس گردآوری سوالات.'
      );
    } finally {
      setIsCurating(false);
    }
  };

  const handleStopBulk = () => {
    bulkCancelledRef.current = true;
    bulkAbortRef.current?.abort();
    setBulkStatusText('عملیات توسط شما متوقف شد؛ تمامی سوالات دریافت‌شده تا این لحظه ذخیره شده‌اند.');
  };

  const handleStartBulkBuild = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setBulkError('برای ساخت انبوه بانک سوالات از منابع آنلاین باید به اینترنت متصل باشید.');
      return;
    }

    bulkCancelledRef.current = false;
    const controller = new AbortController();
    bulkAbortRef.current = controller;

    setIsBulkRunning(true);
    setBulkAddedList([]);
    setBulkAddedCount(0);
    setBulkSkippedCount(0);
    setBulkWavesDone(0);
    setBulkElapsedSec(0);
    setBulkError(null);
    setBulkQuotaNotice(null);
    setBulkStatusText('در حال برنامه‌ریزی موج‌های دریافت و دسته‌بندی متوازن...');

    const orderedCategories: Array<QuestionCategory | 'ALL'> =
      bulkCategoryMode === 'BALANCED'
        ? [...Object.values(QuestionCategory)].sort(
            (a, b) => (categoryCounts.get(a) ?? 0) - (categoryCounts.get(b) ?? 0)
          )
        : [bulkCategoryMode];

    const sessionExtraHashes = new Set<string>();
    let totalAdded = 0;
    let totalSkipped = 0;
    let waveIdx = 0;
    let quotaExhaustedInSession = false;
    let consecutiveEmptyRounds = 0;
    const maxWaves = Math.ceil(bulkTarget / 8) + 6;

    try {
      while (totalAdded < bulkTarget && waveIdx < maxWaves && !bulkCancelledRef.current) {
        const remaining = bulkTarget - totalAdded;
        const parallelSlots = remaining > 22 ? 2 : 1;
        const wavePromises: Array<Promise<CurationCallResult>> = [];
        const activeCategories: Array<QuestionCategory | 'ALL'> = [];

        for (let slot = 0; slot < parallelSlots; slot += 1) {
          if (waveIdx + slot >= maxWaves) break;
          const cat = orderedCategories[(waveIdx + slot) % orderedCategories.length];
          activeCategories.push(cat);
          const remainingEstimate = Math.max(1, bulkTarget - totalAdded - slot * 16);
          const countForWave = Math.min(20, Math.max(6, remainingEstimate + 2));

          const activeMethod =
            quotaExhaustedInSession || bulkStrategy === CurationMethod.WikipediaFa
              ? CurationMethod.WikipediaFa
              : bulkStrategy;

          const preferDirectWiki =
            quotaExhaustedInSession || bulkStrategy === CurationMethod.WikipediaFa;

          const callPromise = onCurateFromWeb({
            method: activeMethod,
            category: cat,
            difficulty: bulkDifficulty,
            topic: bulkTopic.trim() || undefined,
            count: countForWave,
            preferDirectWiki,
            preferPersianOnly: true,
            extraExcludeHashes: Array.from(sessionExtraHashes).slice(-400),
            signal: controller.signal,
          }).then((res) => {
            for (const q of res.added) {
              sessionExtraHashes.add(q.hash);
            }
            totalAdded += res.added.length;
            totalSkipped += res.skippedDuplicates + (res.duplicatesFilteredOnServer ?? 0);

            if (res.quotaHit && !quotaExhaustedInSession && bulkStrategy !== CurationMethod.WikipediaFa) {
              quotaExhaustedInSession = true;
              setBulkQuotaNotice(
                'سهمیه موقت مدل هوش مصنوعی پر شد؛ ادامه موج‌ها به‌صورت خودکار با موتور سریع ویکی‌پدیا فارسی (بدون محدودیت سهمیه) ادامه یافت.'
              );
            }

            setBulkAddedCount(totalAdded);
            setBulkSkippedCount(totalSkipped);
            setBulkWavesDone((prev) => prev + 1);
            if (res.added.length > 0) {
              setBulkAddedList((prev) => [...res.added, ...prev].slice(0, 24));
            }
            return res;
          });

          wavePromises.push(callPromise);
        }

        setBulkStatusText(
          `در حال دریافت هم‌زمان برای: ${activeCategories
            .map((c) => (c === 'ALL' ? 'همه موضوعات' : c))
            .join(' و ')}...`
        );

        const settled = await Promise.allSettled(wavePromises);
        waveIdx += parallelSlots;

        if (bulkCancelledRef.current) break;

        let addedInRound = 0;
        let roundErrors = 0;
        for (const s of settled) {
          if (s.status === 'fulfilled') {
            addedInRound += s.value.added.length;
          } else {
            roundErrors += 1;
            const errMsg = s.reason instanceof Error ? s.reason.message : String(s.reason);
            if (errMsg.includes('429') || errMsg.includes('سهمیه')) {
              quotaExhaustedInSession = true;
              setBulkQuotaNotice(
                'سهمیه موقت مدل هوش مصنوعی پر شد؛ ادامه موج‌ها به‌صورت خودکار با موتور سریع ویکی‌پدیا فارسی (بدون محدودیت سهمیه) ادامه یافت.'
              );
            }
          }
        }

        if (addedInRound === 0) {
          consecutiveEmptyRounds += 1;
          if (roundErrors === settled.length && !quotaExhaustedInSession) {
            setBulkError('خطایی در دریافت آخرین موج رخ داد؛ می‌توانید عملیات را متوقف یا دوباره اجرا کنید.');
            break;
          }
          if (consecutiveEmptyRounds >= 4) {
            setBulkStatusText(
              'در این محور/فیلتر بیشتر موارد موجود تکراری بودند؛ عملیات برای حفظ کیفیت متوقف شد.'
            );
            break;
          }
        } else {
          consecutiveEmptyRounds = 0;
        }
      }

      if (!bulkCancelledRef.current && totalAdded >= bulkTarget) {
        setBulkStatusText(
          `تولید انبوه کامل شد! ${formatPersianNumber(totalAdded)} سوال جدید غیرتکراری با موفقیت در دیتابیس ذخیره شد.`
        );
      }
    } catch (err) {
      if (!bulkCancelledRef.current) {
        setBulkError(
          err instanceof Error ? err.message : 'خطا در اجرای ساخت انبوه بانک سوالات.'
        );
      }
    } finally {
      setIsBulkRunning(false);
      bulkAbortRef.current = null;
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualMessage(null);
    if (mQuestionText.trim().length < 5 || mOptions.some((o) => o.trim().length === 0)) {
      setManualMessage({type: 'err', text: 'متن سوال و هر چهار گزینه باید تکمیل شوند.'});
      return;
    }
    try {
      const res = await onAddManualQuestions([
        {
          category: mCategory,
          difficulty: mDifficulty,
          questionText: mQuestionText.trim(),
          options: mOptions.map((o) => o.trim()) as [string, string, string, string],
          correctIndex: mCorrectIndex,
          explanation: mExplanation.trim() || 'ثبت‌شده توسط کاربر در بانک شخصی.',
          sourceName: mSourceName.trim() || 'یادداشت شخصی کاربر',
          sourceUrl: sanitizeHttpUrl(mSourceUrl),
          media: sanitizeQuestionMedia(mMedia),
          curatedBy: 'ثبت دستی کاربر',
          origin: QuestionOrigin.Manual,
        },
      ]);
      if (res.added.length > 0) {
        setManualMessage({type: 'ok', text: 'سوال جدید با موفقیت در دیتابیس دائمی ذخیره شد.'});
        setMQuestionText('');
        setMOptions(['', '', '', '']);
        setMExplanation('');
        setMSourceName('');
        setMSourceUrl('');
        setMMedia(undefined);
      } else {
        setManualMessage({type: 'err', text: 'سوالی با متن مشابه قبلاً در دیتابیس وجود دارد.'});
      }
    } catch (err) {
      setManualMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ذخیره سوال',
      });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportMessage(null);
    try {
      const text = await file.text();
      const parsed = parseImportedQuestionsText(text, file.name);
      if (parsed.isBackupPayload) {
        setImportMessage({
          type: 'err',
          text: 'این فایل یک نسخه پشتیبان کامل دانانما است؛ لطفاً از بخش «شبکه و پشتیبان» آن را بازیابی کنید.',
        });
        return;
      }
      const res = await onAddManualQuestions(parsed.questions);
      setImportMessage({
        type: 'ok',
        text: `${formatPersianNumber(res.added.length)} سوال جدید به بانک اضافه شد (${formatPersianNumber(res.skippedDuplicates)} مورد تکراری نادیده گرفته شد).`,
      });
    } catch (err) {
      setImportMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در خواندن فایل.',
      });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 py-8 space-y-8">
      {/* Editorial Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden shadow-[var(--card-shadow)]">
        <div className="lg:col-span-7 p-6 md:p-8 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[var(--accent-ink)]">
              ارتقای مستمر گنجینه دانش · {formatPersianNumber(totalQuestions)} سوال فعال
            </p>
            <h1 className="mt-2 font-serif text-2xl md:text-3xl font-bold text-[var(--text-primary)] [text-wrap:balance]">
              گردآوری سوالات با مدل‌های رایگان و منابع آزاد وب
            </h1>
            <p className="mt-3 text-sm leading-[1.85] text-[var(--text-secondary)]">
              برای ارتقای دائمی بانک سوالات، می‌توانید از ترکیب مدل‌های رایگان هوش مصنوعی (Gemini 3.5 Flash Lite و Gemini 4 Hydrogen)، ویکی‌پدیا فارسی زنده، پایگاه‌های جهانی Trivia، ثبت دستی و ورود فایل بهره ببرید.
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-4">
            <label className="inline-flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={meta.autoCurateEnabled}
                onChange={(e) => void onToggleAutoCurate(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer"
              />
              <span className="text-xs font-medium text-[var(--text-primary)]">
                ارتقای خودکار دوره‌ای هنگام اتصال به اینترنت (هر ۲۴ ساعت ۳ سوال تازه)
              </span>
            </label>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              آخرین ارتقای خودکار: {formatPersianDate(meta.lastAutoCurateAt)}
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-subtle)] min-h-[220px]">
          {!bannerLoadError ? (
            <img
              src="/src/assets/images/encyclopedia_archive_banner_1797267129851.jpg"
              alt="کتاب‌های دانشنامه و کارت‌های یادداشت روی میز مطالعه"
              referrerPolicy="no-referrer"
              onError={() => setBannerLoadError(true)}
              className="w-full h-full lg:h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
              <Globe className="w-8 h-8 text-[var(--accent-ink)]" aria-hidden="true" />
              <p className="mt-2 font-serif text-sm font-semibold text-[var(--text-primary)]">
                آرشیو دانشنامه‌ای دانانما
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Curator Mode Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)] w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('web')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'web'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Globe className="w-3.5 h-3.5" aria-hidden="true" />
          <span>گردآوری چندمدلی و وب</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('bulk')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'bulk'
              ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Zap className="w-3.5 h-3.5" aria-hidden="true" />
          <span>ساخت سریع بانک بزرگ (انبوه)</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('manual')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'manual'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>افزودن دستی سوال</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('import')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'import'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
          <span>ورود از فایل JSON / CSV</span>
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'web' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-[var(--card-shadow)]">
          <form onSubmit={handleRunWebCurate} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-6">
                <label
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  htmlFor="curate-method"
                >
                  روش و مدل گردآوری
                </label>
                <select
                  id="curate-method"
                  value={curationMethod}
                  onChange={(e) => setCurationMethod(e.target.value as CurationMethod)}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {METHOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  htmlFor="web-cat"
                >
                  دسته‌بندی موضوعی
                </label>
                <select
                  id="web-cat"
                  value={webCategory}
                  onChange={(e) => setWebCategory(e.target.value as QuestionCategory | 'ALL')}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="ALL">همه موضوعات</option>
                  {Object.values(QuestionCategory).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  htmlFor="web-diff"
                >
                  سطح سختی هدف
                </label>
                <select
                  id="web-diff"
                  value={webDifficulty}
                  onChange={(e) => setWebDifficulty(e.target.value as DifficultyLevel | 'ALL')}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="ALL">همه سطوح (۱ تا ۱۰ · متنوع)</option>
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.level} value={d.value}>
                      {d.shortLabel} · {d.tierTitle} ({formatPersianNumber(d.basePoints)} امتیاز)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedMethodInfo && (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {selectedMethodInfo.hint}
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-7">
                <label
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  htmlFor="web-topic"
                >
                  محور یا کلیدواژه دلخواه (اختیاری)
                </label>
                <input
                  id="web-topic"
                  type="text"
                  value={webTopic}
                  onChange={(e) => setWebTopic(e.target.value)}
                  placeholder="مثلاً: تاریخ ایران، اکتشافات فضایی، برندگان نوبل، شیمی"
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  htmlFor="web-count"
                >
                  تعداد در نوبت
                </label>
                <select
                  id="web-count"
                  value={webCount}
                  onChange={(e) => setWebCount(Number(e.target.value))}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value={5}>۵ سوال</option>
                  <option value={10}>۱۰ سوال</option>
                  <option value={16}>۱۶ سوال</option>
                  <option value={24}>۲۴ سوال (حداکثر تک‌نوبت)</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <button
                  type="submit"
                  disabled={isCurating || !isOnline}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isCurating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>در حال دریافت...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-4 h-4" aria-hidden="true" />
                      <span>گردآوری و ذخیره</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

          {!isOnline && (
            <p className="text-xs text-[var(--warning-text)]">
              در حال حاضر اتصال اینترنت برقرار نیست؛ پس از اتصال، گردآوری وب فعال می‌شود.
            </p>
          )}

          {curateError && (
            <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger-text)] leading-relaxed">
              {curateError}
            </div>
          )}

          {curateResult && (
            <div className="pt-6 border-t border-[var(--border-hairline)] space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--success-ink)]">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {formatPersianNumber(curateResult.added.length)} سوال جدید گردآوری و برای همیشه در دیتابیس ذخیره شد
                    {curateResult.skippedDuplicates + (curateResult.duplicatesFilteredOnServer ?? 0) > 0
                      ? ` (${formatPersianNumber(curateResult.skippedDuplicates + (curateResult.duplicatesFilteredOnServer ?? 0))} مورد تکراری حذف شد)`
                      : ''}
                    .
                  </span>
                </div>
              </div>

              {curateResult.quotaHit && (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-text)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    سهمیه مدل هوش مصنوعی در بخشی از این درخواست پر شده بود و کمبود آن به‌طور خودکار با ویکی‌پدیا فارسی زنده تکمیل شد.
                  </span>
                </div>
              )}

              {curateResult.groundingSources.length > 0 && (
                <div className="text-xs text-[var(--text-secondary)]">
                  <p className="font-semibold text-[var(--text-primary)] mb-1.5">منابع بررسی‌شده:</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {curateResult.groundingSources.map((src, i) => {
                      const safeHref = sanitizeHttpUrl(src.uri);
                      if (!safeHref) return null;
                      return (
                        <a
                          key={i}
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                        >
                          <span>{src.title || safeHref}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] overflow-hidden">
                {curateResult.added.map((q) => (
                  <div
                    key={q.id}
                    data-difficulty-level={getDifficultyMeta(q.difficulty).level}
                    className="diff-card-accent p-4 bg-[var(--bg-input)]"
                  >
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--accent-ink)]">{q.category}</span>
                      <span aria-hidden="true">·</span>
                      <DifficultyBadge
                        difficulty={q.difficulty}
                        showPoints={true}
                        showTierTitle={false}
                        compact={true}
                      />
                      <span aria-hidden="true">·</span>
                      <span>منبع: {q.sourceName}</span>
                      {q.curatedBy && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>روش: {q.curatedBy}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-1.5 font-serif text-base font-semibold text-[var(--text-primary)] whitespace-pre-line">
                      {q.questionText}
                    </p>
                    <p className="mt-1 text-xs text-[var(--success-ink)]">
                      پاسخ صحیح: {q.options[q.correctIndex]}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'bulk' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-6 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
            <div>
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Layers className="w-5 h-5 text-[var(--accent-ink)]" aria-hidden="true" />
                <span>ساخت سریع بانک بزرگ سوالات (موجی و موازی)</span>
              </h2>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed max-w-2xl">
                با اجرای موج‌های موازی و حذف خودکار سوالات تکراری، در زمان کوتاه صدها پرسش غیرتکراری را در دسته‌های خلوت‌تر ذخیره کنید. هر موج بلافاصله در دیتابیس محلی ثبت می‌شود.
              </p>
            </div>
            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
              موجودی فعلی بانک: <strong className="text-[var(--text-primary)]">{formatPersianNumber(totalQuestions)}</strong> سوال
            </div>
          </div>

          <form onSubmit={handleStartBulkBuild} className="space-y-5">
            <div>
              <span className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
                هدف تعداد سوالات جدید برای افزودن به بانک
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {BULK_TARGETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isBulkRunning}
                    onClick={() => setBulkTarget(preset)}
                    className={`px-4 py-2 rounded-lg border text-xs font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-50 ${
                      bulkTarget === preset
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {formatPersianNumber(preset)} سوال جدید
                  </button>
                ))}
                <div className="flex items-center gap-2 mr-auto">
                  <label htmlFor="bulk-custom-count" className="text-xs text-[var(--text-secondary)]">
                    تعداد دلخواه:
                  </label>
                  <input
                    id="bulk-custom-count"
                    type="number"
                    min={10}
                    max={300}
                    step={5}
                    disabled={isBulkRunning}
                    value={bulkTarget}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        setBulkTarget(Math.min(300, Math.max(10, Math.trunc(val))));
                      }
                    }}
                    className="w-20 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-sm text-center tabular-nums text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-5">
                <label
                  htmlFor="bulk-strategy"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  موتور سرعت و منبع تولید
                </label>
                <select
                  id="bulk-strategy"
                  disabled={isBulkRunning}
                  value={bulkStrategy}
                  onChange={(e) =>
                    setBulkStrategy(
                      e.target.value as
                        | CurationMethod.TurboBulk
                        | CurationMethod.WikipediaFa
                        | CurationMethod.MultiModelAuto
                    )
                  }
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value={CurationMethod.TurboBulk}>
                    توربو چندمنبعی (AI + ویکی‌پدیا فارسی — حداکثر سرعت)
                  </option>
                  <option value={CurationMethod.WikipediaFa}>
                    ویکی‌پدیا فارسی انبوه (بدون مصرف سهمیه AI و بدون توقف)
                  </option>
                  <option value={CurationMethod.MultiModelAuto}>
                    چرخش هوشمند مدل‌های Gemini + جستجوی وب
                  </option>
                </select>
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="bulk-category"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  توزیع دسته‌بندی‌ها
                </label>
                <select
                  id="bulk-category"
                  disabled={isBulkRunning}
                  value={bulkCategoryMode}
                  onChange={(e) =>
                    setBulkCategoryMode(e.target.value as 'BALANCED' | QuestionCategory)
                  }
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="BALANCED">
                    توزیع متوازن در همه {formatPersianNumber(Object.values(QuestionCategory).length)} دسته (اولویت با دسته‌های خلوت)
                  </option>
                  {Object.values(QuestionCategory).map((c) => (
                    <option key={c} value={c}>
                      فقط دسته: {c} ({formatPersianNumber(categoryCounts.get(c) ?? 0)} موجود)
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="bulk-diff"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  سطح سختی
                </label>
                <select
                  id="bulk-diff"
                  disabled={isBulkRunning}
                  value={bulkDifficulty}
                  onChange={(e) => setBulkDifficulty(e.target.value as DifficultyLevel | 'ALL')}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="ALL">ترکیبی و متوازن (۱۰ سطح)</option>
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.level} value={d.value}>
                      {d.shortLabel} · {d.tierTitle} ({formatPersianNumber(d.basePoints)} امتیاز)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-8">
                <label
                  htmlFor="bulk-topic"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  محور موضوعی تخصصی (اختیاری — برای تنوع حداکثری خالی بگذارید)
                </label>
                <input
                  id="bulk-topic"
                  type="text"
                  disabled={isBulkRunning}
                  value={bulkTopic}
                  onChange={(e) => setBulkTopic(e.target.value)}
                  placeholder="مثلاً: جغرافیای جهان، اختراعات قرن بیستم، تاریخ ادبیات"
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div className="md:col-span-4 flex items-center gap-2">
                {!isBulkRunning ? (
                  <button
                    type="submit"
                    disabled={!isOnline}
                    className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Zap className="w-4 h-4" aria-hidden="true" />
                    <span>شروع ساخت سریع {formatPersianNumber(bulkTarget)} سوال</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopBulk}
                    className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 text-xs font-semibold text-[var(--danger-text)] hover:opacity-90 transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>توقف عملیات (ذخیره‌شده‌ها حفظ می‌شوند)</span>
                  </button>
                )}
              </div>
            </div>
          </form>

          {(isBulkRunning || bulkAddedCount > 0 || bulkStatusText) && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  {isBulkRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[var(--success-ink)]" aria-hidden="true" />
                  )}
                  <span>{bulkStatusText}</span>
                </div>
                <span className="text-xs font-semibold text-[var(--accent-ink)] tabular-nums">
                  {formatPersianNumber(Math.min(100, Math.round((bulkAddedCount / Math.max(1, bulkTarget)) * 100)))}٪
                </span>
              </div>

              <div className="h-2.5 w-full rounded-full bg-[var(--bg-input)] border border-[var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.round((bulkAddedCount / Math.max(1, bulkTarget)) * 100))}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
                  <span className="text-[var(--text-secondary)] block">افزوده‌شده جدید</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--success-ink)] tabular-nums">
                    {formatPersianNumber(bulkAddedCount)} / {formatPersianNumber(bulkTarget)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
                  <span className="text-[var(--text-secondary)] block">تکراری حذف‌شده</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
                    {formatPersianNumber(bulkSkippedCount)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
                  <span className="text-[var(--text-secondary)] block">موج‌های تکمیل‌شده</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
                    {formatPersianNumber(bulkWavesDone)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
                  <span className="text-[var(--text-secondary)] block">زمان سپری‌شده</span>
                  <strong className="mt-1 block text-sm font-bold text-[var(--text-primary)] tabular-nums">
                    {formatElapsedTime(bulkElapsedSec)}
                  </strong>
                </div>
              </div>

              {bulkQuotaNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-text)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{bulkQuotaNotice}</span>
                </div>
              )}

              {bulkError && (
                <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger-text)]">
                  {bulkError}
                </div>
              )}
            </div>
          )}

          {bulkAddedList.length > 0 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                آخرین سوالات افزوده‌شده در این عملیات ({formatPersianNumber(bulkAddedList.length)} مورد اخیر):
              </p>
              <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] overflow-hidden max-h-[380px] overflow-y-auto">
                {bulkAddedList.map((q) => (
                  <div
                    key={q.id}
                    data-difficulty-level={getDifficultyMeta(q.difficulty).level}
                    className="diff-card-accent p-3.5 bg-[var(--bg-input)]"
                  >
                    <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--accent-ink)]">{q.category}</span>
                      <span aria-hidden="true">·</span>
                      <DifficultyBadge
                        difficulty={q.difficulty}
                        showPoints={true}
                        showTierTitle={false}
                        compact={true}
                      />
                      <span aria-hidden="true">·</span>
                      <span>{q.curatedBy || q.sourceName}</span>
                    </div>
                    <p className="mt-1 font-serif text-sm font-semibold text-[var(--text-primary)] line-clamp-2">
                      {q.questionText}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'manual' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 shadow-[var(--card-shadow)]">
          <form onSubmit={handleManualSubmit} className="space-y-5 max-w-5xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  دسته‌بندی
                </label>
                <select
                  value={mCategory}
                  onChange={(e) => setMCategory(e.target.value as QuestionCategory)}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {Object.values(QuestionCategory).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    سطح سختی (۱ تا ۱۰)
                  </label>
                  <DifficultyBadge
                    difficulty={mDifficulty}
                    showPoints={true}
                    showMeter={true}
                    compact={true}
                  />
                </div>
                <select
                  value={mDifficulty}
                  onChange={(e) => setMDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {DIFFICULTY_LEVELS.map((d) => (
                    <option key={d.level} value={d.value}>
                      {d.shortLabel} · {d.tierTitle} ({formatPersianNumber(d.basePoints)} امتیاز)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                متن سوال
              </label>
              <textarea
                rows={2}
                value={mQuestionText}
                onChange={(e) => setMQuestionText(e.target.value)}
                placeholder="صورت سوال چهارگزینه‌ای را بنویسید..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                چهار گزینه (گزینه صحیح را انتخاب کنید)
              </p>
              {mOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="manual-correct"
                    checked={mCorrectIndex === idx}
                    onChange={() => setMCorrectIndex(idx)}
                    aria-label={`انتخاب گزینه ${idx + 1} به‌عنوان پاسخ صحیح`}
                    className="h-4 w-4 accent-[var(--success)] cursor-pointer"
                  />
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...mOptions] as [string, string, string, string];
                      next[idx] = e.target.value;
                      setMOptions(next);
                    }}
                    placeholder={`گزینه ${formatPersianNumber(idx + 1)}`}
                    className="flex-1 h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                توضیح دانشنامه‌ای پاسخ (نمایش پس از انتخاب گزینه)
              </label>
              <textarea
                rows={2}
                value={mExplanation}
                onChange={(e) => setMExplanation(e.target.value)}
                placeholder="توضیح کوتاه برای یادگیری عمیق‌تر..."
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <QuestionMediaEditor value={mMedia} onChange={setMMedia} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  نام منبع
                </label>
                <input
                  type="text"
                  value={mSourceName}
                  onChange={(e) => setMSourceName(e.target.value)}
                  placeholder="مثلاً: دانشنامه بریتانیکا / کتاب تاریخ"
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  آدرس منبع (اختیاری)
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={mSourceUrl}
                  onChange={(e) => setMSourceUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            </div>

            {manualMessage && (
              <div
                className={`rounded-lg border px-4 py-2.5 text-xs ${
                  manualMessage.type === 'ok'
                    ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                    : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                }`}
              >
                {manualMessage.text}
              </div>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>ذخیره دائمی در بانک سوالات</span>
            </button>
          </form>
        </section>
      )}

      {activeTab === 'import' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-5 shadow-[var(--card-shadow)]">
          <div>
            <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
              ورود دسته‌جمعی سوالات از فایل
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
              می‌توانید فهرست سوالات خود را در قالب فایل <span className="font-mono">CSV</span> (سازگار با اکسل ویندوز) یا <span className="font-mono">JSON</span> بارگذاری کنید تا به‌صورت خودکار موارد غیرتکراری به دیتابیس اضافه شوند.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer">
              <FileUp className="w-4 h-4" aria-hidden="true" />
              <span>انتخاب فایل JSON یا CSV</span>
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                const sampleCsv =
                  '\uFEFFcategory,questionText,option1,option2,option3,option4,correctIndex,explanation,sourceName,sourceUrl,difficulty\n' +
                  '"جغرافیا و ملل","پایتخت کشور ایسلند کدام شهر است؟","اسلو","ریکیاویک","هلسینکی","کپنهاگ",2,"ریکیاویک شمالی‌ترین پایتخت یک کشور مستقل در جهان است.","Encyclopaedia Britannica","https://www.britannica.com/place/Reykjavik","سطح ۲"\n';
                downloadTextFile('dananama-sample.csv', sampleCsv, 'text/csv;charset=utf-8');
              }}
              className="px-4 py-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              دانلود فایل نمونه CSV
            </button>
          </div>

          {importMessage && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs ${
                importMessage.type === 'ok'
                  ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                  : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
              }`}
            >
              {importMessage.text}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
