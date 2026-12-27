import React, {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  FileUp,
  Globe,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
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
import {
  buildDuplicateIndex,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
} from '../utils/deduplication';
import {DIFFICULTY_LEVELS, getDifficultyMeta} from '../utils/difficulty';
import {
  analyzeImportedDrafts,
  buildSampleCsvContent,
  buildSampleJsonContent,
  downloadTextFile,
  formatPersianDate,
  formatPersianNumber,
  ImportAnalysisResult,
  ImportRowStatus,
  parseImportedQuestionsText,
  sanitizeHttpUrl,
} from '../utils/importExport';
import {sanitizeQuestionMedia} from '../utils/media';
import {hasBlankPlaceholder} from '../utils/questionQuality';
import {DifficultyBadge} from './DifficultyBadge';
import {QualityAuditPanel} from './QualityAuditPanel';
import {QuestionCodeBadge} from './QuestionCodeBadge';
import {QuestionMediaEditor} from './QuestionMediaEditor';
import {MathRichText, QuestionVisuals} from './QuestionVisuals';

interface CurationCallResult {
  added: KnowledgeQuestion[];
  skippedDuplicates: number;
  groundingSources: Array<{title: string; uri: string}>;
  usedMethods?: string[];
  quotaHit?: boolean;
  duplicatesFilteredOnServer?: number;
  qualityRejectedCount?: number;
  qualityRejectionReasons?: Record<string, number>;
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
    inputs: NewQuestionInput[],
    options?: {skipSimilar?: boolean}
  ) => Promise<{
    added: KnowledgeQuestion[];
    skippedDuplicates: number;
    skippedSimilar?: number;
  }>;
  onToggleAutoCurate: (enabled: boolean) => Promise<void>;
  onDeleteQuestionsBulk?: (questionIds: string[]) => Promise<number>;
  onEditQuestion?: (question: KnowledgeQuestion) => void;
  onNavigateBackup?: () => void;
}

type CuratorTab = 'web' | 'bulk' | 'manual' | 'import' | 'audit';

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
  onDeleteQuestionsBulk,
  onEditQuestion,
  onNavigateBackup,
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
  const [bulkQualityRejectedCount, setBulkQualityRejectedCount] = useState(0);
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
  const [mAllowSimilarOverride, setMAllowSimilarOverride] = useState(false);
  const [manualMessage, setManualMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // Build inverted duplicate index once per question bank update instead of every keystroke
  const bankDuplicateIndex = useMemo(() => buildDuplicateIndex(questions), [questions]);
  const deferredMQuestionText = useDeferredValue(mQuestionText);
  const deferredMOptions = useDeferredValue(mOptions);

  // Live duplicate check for manual question creation
  const mHasDuplicateOptions = useMemo(
    () => hasDuplicateInternalOptions(mOptions),
    [mOptions]
  );

  const mHasBlankMarker = useMemo(
    () =>
      hasBlankPlaceholder(mQuestionText) || mOptions.some((o) => hasBlankPlaceholder(o)),
    [mQuestionText, mOptions]
  );

  const mDuplicateCheck = useMemo(() => {
    const trimmed = deferredMQuestionText.trim();
    if (trimmed.length < 5) return null;
    const match = findDuplicateInIndex(
      {
        questionText: trimmed,
        options: deferredMOptions,
        correctIndex: mCorrectIndex,
        category: mCategory,
      },
      bankDuplicateIndex
    );
    return match.kind === 'none' ? null : match;
  }, [deferredMQuestionText, deferredMOptions, mCorrectIndex, mCategory, bankDuplicateIndex]);

  useEffect(() => {
    setMAllowSimilarOverride(false);
  }, [mQuestionText, mDuplicateCheck?.matchedItem?.id]);

  // File import preview state
  const [importMessage, setImportMessage] = useState<{
    type: 'ok' | 'err' | 'backup';
    text: string;
  } | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importFormat, setImportFormat] = useState<'json' | 'csv' | null>(null);
  const [importDelimiter, setImportDelimiter] = useState<string | null>(null);
  const [importAnalysis, setImportAnalysis] = useState<ImportAnalysisResult | null>(null);
  const [importFilter, setImportFilter] = useState<'ALL' | ImportRowStatus>('ALL');
  const [importPage, setImportPage] = useState(1);
  const [importSelectedRows, setImportSelectedRows] = useState<Set<number>>(new Set());
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isCommittingImport, setIsCommittingImport] = useState(false);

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
    setBulkQualityRejectedCount(0);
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
    let totalQualityRejected = 0;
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
            totalQualityRejected += res.qualityRejectedCount ?? 0;

            if (res.quotaHit && !quotaExhaustedInSession && bulkStrategy !== CurationMethod.WikipediaFa) {
              quotaExhaustedInSession = true;
              setBulkQuotaNotice(
                'سهمیه موقت مدل هوش مصنوعی پر شد؛ ادامه موج‌ها به‌صورت خودکار با موتور سریع ویکی‌پدیا فارسی (بدون محدودیت سهمیه) ادامه یافت.'
              );
            }

            setBulkAddedCount(totalAdded);
            setBulkSkippedCount(totalSkipped);
            setBulkQualityRejectedCount(totalQualityRejected);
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
    if (mHasDuplicateOptions) {
      setManualMessage({
        type: 'err',
        text: 'دو یا چند گزینه یکسان هستند؛ هر چهار گزینه باید کاملاً متفاوت باشند.',
      });
      return;
    }
    if (mHasBlankMarker) {
      setManualMessage({
        type: 'err',
        text: 'استفاده از جای‌خالی (___ یا «جای خالی») مجاز نیست؛ لطفاً صورت سوال را کامل و مفهومی بنویسید.',
      });
      return;
    }
    if (mDuplicateCheck?.kind === 'exact') {
      setManualMessage({
        type: 'err',
        text: 'این سوال با یکی از سوالات موجود در بانک دقیقاً تکراری است و ثبت آن مجاز نیست.',
      });
      return;
    }
    if (mDuplicateCheck?.kind === 'similar' && !mAllowSimilarOverride) {
      setManualMessage({
        type: 'err',
        text: 'سوالی با شباهت بالا شناسایی شد. در صورت اطمینان از مستقل بودن سوال، گزینه تایید زیر هشدار را علامت بزنید.',
      });
      return;
    }
    try {
      const res = await onAddManualQuestions(
        [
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
        ],
        {skipSimilar: !(mDuplicateCheck?.kind === 'similar' && mAllowSimilarOverride)}
      );
      if (res.added.length > 0) {
        setManualMessage({type: 'ok', text: 'سوال جدید با موفقیت در دیتابیس دائمی ذخیره شد.'});
        setMQuestionText('');
        setMOptions(['', '', '', '']);
        setMExplanation('');
        setMSourceName('');
        setMSourceUrl('');
        setMMedia(undefined);
        setMAllowSimilarOverride(false);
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

  const clearImportPreview = () => {
    setImportAnalysis(null);
    setImportFileName(null);
    setImportFormat(null);
    setImportDelimiter(null);
    setImportFilter('ALL');
    setImportSelectedRows(new Set());
  };

  const processImportFile = async (file: File) => {
    setImportMessage(null);
    clearImportPreview();
    try {
      const text = await file.text();
      const parsed = parseImportedQuestionsText(text, file.name);
      if (parsed.isBackupPayload) {
        setImportMessage({
          type: 'backup',
          text: 'این فایل یک نسخه پشتیبان کامل دانانما است؛ لطفاً از بخش «شبکه و پشتیبان» آن را بازیابی کنید.',
        });
        return;
      }
      const analysis = analyzeImportedDrafts(parsed.drafts, questions);
      const initialSelected = new Set<number>();
      for (const row of analysis.rows) {
        if (row.selected && (row.status === 'READY' || row.status === 'SIMILAR')) {
          initialSelected.add(row.rowNumber);
        }
      }
      setImportFileName(file.name);
      setImportFormat(parsed.detectedFormat === 'csv' ? 'csv' : 'json');
      setImportDelimiter(parsed.detectedDelimiter ?? null);
      setImportAnalysis(analysis);
      setImportSelectedRows(initialSelected);
      setImportFilter('ALL');
      setImportPage(1);
    } catch (err) {
      setImportMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در خواندن فایل.',
      });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await processImportFile(file);
    } finally {
      e.target.value = '';
    }
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processImportFile(file);
    }
  };

  const toggleImportRow = (rowNumber: number, status: ImportRowStatus) => {
    if (status === 'DUPLICATE' || status === 'INVALID') return;
    setImportSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  };

  const handleSelectAllReady = () => {
    if (!importAnalysis) return;
    const next = new Set<number>();
    for (const row of importAnalysis.rows) {
      if (row.status === 'READY') next.add(row.rowNumber);
    }
    setImportSelectedRows(next);
  };

  const handleCommitImport = async () => {
    if (!importAnalysis || importSelectedRows.size === 0) return;
    const chosenInputs = importAnalysis.rows
      .filter((r) => importSelectedRows.has(r.rowNumber) && r.status !== 'DUPLICATE' && r.status !== 'INVALID')
      .map((r) => r.input);
    if (chosenInputs.length === 0) return;

    setIsCommittingImport(true);
    setImportMessage(null);
    try {
      const res = await onAddManualQuestions(chosenInputs, {skipSimilar: false});
      const skippedCount = res.skippedDuplicates + (res.skippedSimilar ?? 0);
      setImportMessage({
        type: 'ok',
        text: `${formatPersianNumber(res.added.length)} سوال جدید با موفقیت ذخیره شد${
          skippedCount > 0 ? ` (${formatPersianNumber(skippedCount)} مورد تکراری نادیده گرفته شد)` : ''
        }.`,
      });
      clearImportPreview();
    } catch (err) {
      setImportMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'خطا در ثبت سوالات انتخاب‌شده.',
      });
    } finally {
      setIsCommittingImport(false);
    }
  };

  const IMPORT_PAGE_SIZE = 50;

  const filteredImportRows = useMemo(() => {
    if (!importAnalysis) return [];
    if (importFilter === 'ALL') return importAnalysis.rows;
    return importAnalysis.rows.filter((r) => r.status === importFilter);
  }, [importAnalysis, importFilter]);

  const importTotalPages = Math.max(1, Math.ceil(filteredImportRows.length / IMPORT_PAGE_SIZE));
  const safeImportPage = Math.min(importPage, importTotalPages);
  const pagedImportRows = useMemo(() => {
    const start = (safeImportPage - 1) * IMPORT_PAGE_SIZE;
    return filteredImportRows.slice(start, start + IMPORT_PAGE_SIZE);
  }, [filteredImportRows, safeImportPage]);

  const delimiterLabel =
    importDelimiter === ';'
      ? 'سمی‌کالن (;)'
      : importDelimiter === '\t'
        ? 'تب (TSV)'
        : importDelimiter === ','
          ? 'کاما (,)'
          : null;

  return (
    <div className="app-page-container px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-7">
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
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'audit'
              ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-sm'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span>پایش و پاکسازی کیفیت</span>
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

            {webCategory === QuestionCategory.MathLogic && (
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--accent-ink)]/30 bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)] leading-relaxed">
                <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--accent-ink)] mt-0.5" aria-hidden="true" />
                <span>
                  برای دسته‌بندی <strong>«ریاضیات و منطق»</strong> هیچ سوال جای‌خالی (<span dir="ltr">___</span>) یا تعریف خام دانشنامه‌ای تولید نمی‌شود؛ تمام سوالات به‌صورت مسائل واقعی عددی، هندسی، منطقی و مفهومی همراه با فرمول ریاضی، گزینه‌های هم‌تراز و راه‌حل گام‌به‌گام تاییدشده ساخته می‌شوند.
                </span>
              </div>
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
                    {formatPersianNumber(curateResult.added.length)} سوال جدید استاندارد گردآوری و در دیتابیس ذخیره شد
                    {curateResult.skippedDuplicates + (curateResult.duplicatesFilteredOnServer ?? 0) > 0
                      ? ` (${formatPersianNumber(curateResult.skippedDuplicates + (curateResult.duplicatesFilteredOnServer ?? 0))} مورد تکراری حذف شد)`
                      : ''}
                    .
                  </span>
                </div>
                {(curateResult.qualityRejectedCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--warning-text)]">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      پالایش خودکار: {formatPersianNumber(curateResult.qualityRejectedCount ?? 0)} پیش‌نویس بی‌کیفیت یا جای‌خالی رد شد
                    </span>
                  </span>
                )}
              </div>

              {curateResult.qualityRejectionReasons &&
                Object.keys(curateResult.qualityRejectionReasons).length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="font-semibold text-[var(--text-primary)]">علت‌های رد در دروازه کیفیت:</span>
                    {Object.entries(curateResult.qualityRejectionReasons).map(([reason, cnt]) => (
                      <span
                        key={reason}
                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 tabular-nums"
                      >
                        {reason}: {formatPersianNumber(cnt)}
                      </span>
                    ))}
                  </div>
                )}

              {curateResult.quotaHit && (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning-text)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    سهمیه مدل هوش مصنوعی در بخشی از این درخواست پر شده بود و کمبود آن به‌طور خودکار با منابع استاندارد جایگزین تکمیل شد.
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
                    className="diff-card-accent p-4 bg-[var(--bg-input)] space-y-2"
                  >
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                      {q.code && <QuestionCodeBadge code={q.code} compact={true} />}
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
                    <p className="font-serif text-base font-semibold text-[var(--text-primary)] whitespace-pre-line">
                      <MathRichText text={q.questionText} />
                    </p>
                    {q.media && <QuestionVisuals media={q.media} compact={true} />}
                    <p className="text-xs text-[var(--success-ink)]">
                      پاسخ صحیح: <MathRichText text={q.options[q.correctIndex]} />
                    </p>
                    {q.explanation && (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                        <MathRichText text={q.explanation} />
                      </p>
                    )}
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

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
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
                <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2.5">
                  <span className="text-[var(--warning-text)] block">ردشده در پالایش کیفیت</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--warning-text)] tabular-nums">
                    {formatPersianNumber(bulkQualityRejectedCount)}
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
                      {q.code && <QuestionCodeBadge code={q.code} compact={true} />}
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
              {mHasBlankMarker && (
                <p className="mt-2 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2 text-xs text-[var(--danger-text)]">
                  استفاده از جای‌خالی (<span dir="ltr">___</span> یا «جای خالی») مجاز نیست؛ لطفاً سوال را به‌صورت کامل و مفهومی بنویسید.
                </p>
              )}
              {mDuplicateCheck && (
                <div
                  className={`mt-2.5 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed ${
                    mDuplicateCheck.kind === 'exact'
                      ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
                      : 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1.5 min-w-0">
                    <p className="font-semibold">
                      {mDuplicateCheck.kind === 'exact'
                        ? `سوال تکراری دقیق شناسایی شد (${formatPersianNumber(Math.round(mDuplicateCheck.score * 100))}٪ شباهت)`
                        : `هشدار شباهت بالا با یک سوال موجود (${formatPersianNumber(Math.round(mDuplicateCheck.score * 100))}٪ شباهت)`}
                    </p>
                    <p className="opacity-90">{mDuplicateCheck.reason}</p>
                    {mDuplicateCheck.matchedItem && (
                      <p className="text-[11px] opacity-90">
                        مورد منطبق: «{mDuplicateCheck.matchedItem.questionText}»
                      </p>
                    )}
                    {mDuplicateCheck.kind === 'similar' && (
                      <label className="pt-1 flex items-center gap-2 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mAllowSimilarOverride}
                          onChange={(e) => setMAllowSimilarOverride(e.target.checked)}
                          className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer"
                        />
                        <span>با علم به شباهت، به‌عنوان سوال مستقل ثبت شود</span>
                      </label>
                    )}
                  </div>
                </div>
              )}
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
              {mHasDuplicateOptions && (
                <p className="text-xs text-[var(--danger-text)]">
                  گزینه‌های تکراری شناسایی شد؛ هر چهار گزینه باید متفاوت باشند.
                </p>
              )}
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
              disabled={
                mHasDuplicateOptions ||
                mHasBlankMarker ||
                mDuplicateCheck?.kind === 'exact' ||
                (mDuplicateCheck?.kind === 'similar' && !mAllowSimilarOverride)
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>ذخیره دائمی در بانک سوالات</span>
            </button>
          </form>
        </section>
      )}

      {activeTab === 'import' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 space-y-6 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-serif text-lg font-bold text-[var(--text-primary)]">
                ورود دسته‌جمعی سوالات از فایل با پیش‌نمایش هوشمند
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed max-w-2xl">
                فایل <span className="font-mono">CSV</span> / <span className="font-mono">TSV</span> اکسل یا <span className="font-mono">JSON</span> کامل (با پشتیبانی از ۱۶ دسته‌بندی، ۱۰ سطح سختی، فرمول LaTeX، شکل و نمودار) را بارگذاری کنید. پیش از ذخیره، تمام ردیف‌ها با بانک فعلی و ردیف‌های همین فایل برای کشف تکراری و خطا بررسی می‌شوند.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    'dananama-sample.csv',
                    buildSampleCsvContent(),
                    'text/csv;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--success-ink)]" aria-hidden="true" />
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>دانلود نمونه CSV اکسل</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    'dananama-sample.json',
                    buildSampleJsonContent(),
                    'application/json;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <FileJson className="w-3.5 h-3.5 text-[var(--accent-ink)]" aria-hidden="true" />
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>دانلود نمونه JSON کامل</span>
              </button>
            </div>
          </div>

          {/* Drag & Drop File Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={handleDropFile}
            className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
              isDraggingFile
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
            }`}
          >
            <FileUp className="w-8 h-8 mx-auto text-[var(--accent-ink)]" aria-hidden="true" />
            <p className="mt-2.5 text-sm font-medium text-[var(--text-primary)]">
              فایل سوالات را اینجا بکشید و رها کنید یا از سیستم انتخاب نمایید
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              پشتیبانی از جداکننده کاما، سمی‌کالن و تب، سلول‌های چندخطی اکسل، ارقام فارسی و ستون‌های فرمول/شکل/نمودار
            </p>
            <label className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer">
              <FileUp className="w-4 h-4" aria-hidden="true" />
              <span>انتخاب فایل JSON / CSV / TSV</span>
              <input
                type="file"
                accept=".json,.csv,.tsv,application/json,text/csv,text/tab-separated-values"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>

          {importMessage && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
                importMessage.type === 'ok'
                  ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]'
                  : importMessage.type === 'backup'
                    ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)]'
                    : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]'
              }`}
            >
              <span>{importMessage.text}</span>
              {importMessage.type === 'backup' && onNavigateBackup && (
                <button
                  type="button"
                  onClick={onNavigateBackup}
                  className="px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-medium hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  رفتن به بخش شبکه و پشتیبان
                </button>
              )}
            </div>
          )}

          {/* Full Pre-Commit Preview Table */}
          {importAnalysis && (
            <div className="space-y-4 pt-4 border-t border-[var(--border-hairline)]">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    گزارش پیش‌نمایش فایل: {importFileName}
                  </span>
                  {importFormat && (
                    <span className="font-mono px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-primary)] uppercase">
                      {importFormat}
                    </span>
                  )}
                  {delimiterLabel && (
                    <span>جداکننده تشخیص‌داده‌شده: {delimiterLabel}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={clearImportPreview}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--danger-ink)] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>پاک‌کردن پیش‌نمایش</span>
                </button>
              </div>

              {/* Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5">
                  <span className="text-[var(--text-muted)] block">کل ردیف‌ها</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
                    {formatPersianNumber(importAnalysis.counts.total)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2.5">
                  <span className="text-[var(--success-text)] block">آماده ثبت</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--success-ink)] tabular-nums">
                    {formatPersianNumber(importAnalysis.counts.ready)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5">
                  <span className="text-[var(--warning-text)] block">مشابه (نیازمند بررسی)</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--warning-text)] tabular-nums">
                    {formatPersianNumber(importAnalysis.counts.similar)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5">
                  <span className="text-[var(--danger-text)] block">تکراری دقیق (مسدود)</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--danger-text)] tabular-nums">
                    {formatPersianNumber(importAnalysis.counts.duplicate)}
                  </strong>
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
                  <span className="text-[var(--text-secondary)] block">نامعتبر</span>
                  <strong className="mt-1 block text-base font-bold text-[var(--text-primary)] tabular-nums">
                    {formatPersianNumber(importAnalysis.counts.invalid)}
                  </strong>
                </div>
              </div>

              {/* Filter Tabs + Quick Selection */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)]">
                  {(
                    [
                      ['ALL', 'همه', importAnalysis.counts.total],
                      ['READY', 'آماده', importAnalysis.counts.ready],
                      ['SIMILAR', 'مشابه', importAnalysis.counts.similar],
                      ['DUPLICATE', 'تکراری', importAnalysis.counts.duplicate],
                      ['INVALID', 'نامعتبر', importAnalysis.counts.invalid],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setImportFilter(key);
                        setImportPage(1);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        importFilter === key
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label} ({formatPersianNumber(count)})
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={handleSelectAllReady}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    انتخاب همه آماده
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportSelectedRows(new Set())}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    لغو انتخاب همه
                  </button>
                </div>
              </div>

              {/* Mobile stacked cards for import preview */}
              <div className="md:hidden space-y-2.5">
                {pagedImportRows.length === 0 ? (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-8 text-center text-xs text-[var(--text-muted)]">
                    ردیفی در این فیلتر وجود ندارد.
                  </div>
                ) : (
                  pagedImportRows.map((row) => {
                    const isLocked = row.status === 'DUPLICATE' || row.status === 'INVALID';
                    const isChecked = importSelectedRows.has(row.rowNumber);
                    const diffMeta = getDifficultyMeta(row.input.difficulty);
                    const statusBadgeClass =
                      row.status === 'READY'
                        ? 'bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-border)]'
                        : row.status === 'SIMILAR'
                          ? 'bg-[var(--warning-soft)] text-[var(--warning-text)] border-[var(--warning-border)]'
                          : row.status === 'DUPLICATE'
                            ? 'bg-[var(--danger-soft)] text-[var(--danger-text)] border-[var(--danger-border)]'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]';
                    const statusLabel =
                      row.status === 'READY'
                        ? 'آماده'
                        : row.status === 'SIMILAR'
                          ? 'مشابه'
                          : row.status === 'DUPLICATE'
                            ? 'تکراری'
                            : 'نامعتبر';
                    return (
                      <article
                        key={row.rowNumber}
                        data-difficulty-level={diffMeta.level}
                        className={`diff-card-accent rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 space-y-2 text-xs ${
                          isLocked ? 'opacity-75' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked && !isLocked}
                              disabled={isLocked}
                              onChange={() => toggleImportRow(row.rowNumber, row.status)}
                              aria-label={`انتخاب ردیف ${row.rowNumber}`}
                              className="h-4 w-4 accent-[var(--accent)] rounded"
                            />
                            <span className="tabular-nums text-[var(--text-muted)]">
                              ردیف {formatPersianNumber(row.rowNumber)}
                            </span>
                            {row.input.code && (
                              <QuestionCodeBadge code={row.input.code} compact={true} interactive={false} />
                            )}
                          </label>
                          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass}`}>
                            {statusLabel}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[var(--text-primary)] leading-6">
                          {row.input.questionText || '—'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <span>{row.input.category}</span>
                          <span aria-hidden="true">·</span>
                          <DifficultyBadge
                            difficulty={row.input.difficulty}
                            showPoints={false}
                            showTierTitle={false}
                            compact={true}
                          />
                        </div>
                        {(row.reason || row.matchedQuestionText || row.warnings.length > 0) && (
                          <div className="pt-1.5 border-t border-[var(--border-hairline)] space-y-1 text-[11px]">
                            {row.reason && <p className="text-[var(--text-primary)]">{row.reason}</p>}
                            {row.matchedQuestionText && (
                              <p className="text-[var(--text-muted)] line-clamp-2">
                                منطبق با: «{row.matchedQuestionText}»
                              </p>
                            )}
                            {row.warnings.map((w, idx) => (
                              <p key={idx} className="text-[var(--warning-text)]">{w}</p>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>

              {/* Preview Data Table (Desktop) */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]">
                      <th className="py-2.5 px-3 font-semibold w-10 text-center">ثبت</th>
                      <th className="py-2.5 px-3 font-semibold w-12">ردیف</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">کد</th>
                      <th className="py-2.5 px-3 font-semibold">متن سوال و رسانه</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">دسته‌بندی</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">سختی</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">وضعیت</th>
                      <th className="py-2.5 px-3 font-semibold">توضیح / سوال مشابه</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {pagedImportRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-xs text-[var(--text-muted)]"
                        >
                          ردیفی در این فیلتر وجود ندارد.
                        </td>
                      </tr>
                    ) : (
                      pagedImportRows.map((row) => {
                        const isLocked = row.status === 'DUPLICATE' || row.status === 'INVALID';
                        const isChecked = importSelectedRows.has(row.rowNumber);
                        const diffMeta = getDifficultyMeta(row.input.difficulty);
                        const mediaTags = [
                          row.input.media?.formulaLatex ? 'فرمول' : '',
                          row.input.media?.imageUrl ? 'تصویر' : '',
                          row.input.media?.chart ? 'نمودار' : '',
                        ].filter(Boolean);

                        const statusBadgeClass =
                          row.status === 'READY'
                            ? 'bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-border)]'
                            : row.status === 'SIMILAR'
                              ? 'bg-[var(--warning-soft)] text-[var(--warning-text)] border-[var(--warning-border)]'
                              : row.status === 'DUPLICATE'
                                ? 'bg-[var(--danger-soft)] text-[var(--danger-text)] border-[var(--danger-border)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]';

                        const statusLabel =
                          row.status === 'READY'
                            ? 'آماده'
                            : row.status === 'SIMILAR'
                              ? 'مشابه'
                              : row.status === 'DUPLICATE'
                                ? 'تکراری'
                                : 'نامعتبر';

                        return (
                          <tr
                            key={row.rowNumber}
                            data-difficulty-level={diffMeta.level}
                            className={`diff-row-accent ${
                              isLocked ? 'opacity-70 bg-[var(--bg-input)]/40' : 'hover:bg-[var(--bg-input)]'
                            }`}
                          >
                            <td className="py-3 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked && !isLocked}
                                disabled={isLocked}
                                onChange={() => toggleImportRow(row.rowNumber, row.status)}
                                aria-label={`انتخاب ردیف ${row.rowNumber}`}
                                className="h-4 w-4 accent-[var(--accent)] rounded cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-3 px-3 tabular-nums text-[var(--text-muted)]">
                              {formatPersianNumber(row.rowNumber)}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {row.input.code ? (
                                <QuestionCodeBadge
                                  code={row.input.code}
                                  compact={true}
                                  interactive={false}
                                />
                              ) : (
                                <span className="text-[11px] text-[var(--text-muted)]">خودکار</span>
                              )}
                            </td>
                            <td className="py-3 px-3 max-w-sm">
                              <p className="text-[var(--text-primary)] font-medium leading-relaxed line-clamp-2">
                                {row.input.questionText || '—'}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                                <span>پاسخ: {row.input.options[row.input.correctIndex] || '—'}</span>
                                {mediaTags.length > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[var(--accent-ink)] font-medium">
                                      {mediaTags.join(' / ')}
                                    </span>
                                  </>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-[var(--text-secondary)]">
                              {row.input.category}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <DifficultyBadge
                                difficulty={row.input.difficulty}
                                showPoints={false}
                                showTierTitle={false}
                                compact={true}
                              />
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass}`}
                              >
                                {statusLabel}
                              </span>
                            </td>
                            <td className="py-3 px-3 max-w-xs space-y-1 text-[11px] leading-relaxed">
                              {row.reason && (
                                <p className="text-[var(--text-primary)]">{row.reason}</p>
                              )}
                              {row.matchedQuestionText && (
                                <p className="text-[var(--text-muted)] line-clamp-2">
                                  منطبق با: «{row.matchedQuestionText}»
                                  {row.duplicateSource === 'file' ? ' (در همین فایل)' : ' (در بانک)'}
                                </p>
                              )}
                              {row.warnings.map((w, idx) => (
                                <p key={idx} className="text-[var(--warning-text)]">
                                  {w}
                                </p>
                              ))}
                              {!row.reason && row.warnings.length === 0 && (
                                <span className="text-[var(--text-muted)]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {importTotalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)] tabular-nums">
                  <span>
                    صفحه {formatPersianNumber(safeImportPage)} از {formatPersianNumber(importTotalPages)} ({formatPersianNumber(filteredImportRows.length)} ردیف)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeImportPage <= 1}
                      onClick={() => setImportPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                    >
                      صفحه قبل
                    </button>
                    <button
                      type="button"
                      disabled={safeImportPage >= importTotalPages}
                      onClick={() => setImportPage((p) => Math.min(importTotalPages, p + 1))}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                    >
                      صفحه بعد
                    </button>
                  </div>
                </div>
              )}

              {/* Commit Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                  تعداد انتخاب‌شده برای ذخیره نهایی:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {formatPersianNumber(importSelectedRows.size)}
                  </strong>{' '}
                  سوال
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={clearImportPreview}
                    disabled={isCommittingImport}
                    className="px-4 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={importSelectedRows.size === 0 || isCommittingImport}
                    onClick={() => void handleCommitImport()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isCommittingImport ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      ثبت {formatPersianNumber(importSelectedRows.size)} سوال انتخاب‌شده
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'audit' && (
        <QualityAuditPanel
          questions={questions}
          onEditQuestion={onEditQuestion}
          onDeleteQuestionsBulk={onDeleteQuestionsBulk}
        />
      )}
    </div>
  );
};
