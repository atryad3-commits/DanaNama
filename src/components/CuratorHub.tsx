import React, {useState} from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import {
  CurationMethod,
  DifficultyLevel,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionOrigin,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {
  downloadTextFile,
  formatPersianDate,
  formatPersianNumber,
  parseImportedQuestionsText,
  sanitizeHttpUrl,
} from '../utils/importExport';

interface CuratorHubProps {
  meta: UserKnowledgeMeta;
  totalQuestions: number;
  onCurateFromWeb: (params: {
    method: CurationMethod;
    category: QuestionCategory | 'ALL';
    difficulty: DifficultyLevel | 'ALL';
    topic?: string;
    count: number;
  }) => Promise<{
    added: KnowledgeQuestion[];
    skippedDuplicates: number;
    groundingSources: Array<{title: string; uri: string}>;
  }>;
  onAddManualQuestions: (
    inputs: NewQuestionInput[]
  ) => Promise<{added: KnowledgeQuestion[]; skippedDuplicates: number}>;
  onToggleAutoCurate: (enabled: boolean) => Promise<void>;
}

type CuratorTab = 'web' | 'manual' | 'import';

const METHOD_OPTIONS: Array<{value: CurationMethod; label: string; hint: string}> = [
  {
    value: CurationMethod.MultiModelAuto,
    label: 'هوشمند چندمدلی و چندمنبعی (توصیه‌شده)',
    hint: 'مدل‌های رایگان Gemini 3.5 Flash Lite و Gemini 4 Hydrogen را همراه با ویکی‌پدیا فارسی به‌طور خودکار جابه‌جا می‌کند.',
  },
  {
    value: CurationMethod.WikipediaFa,
    label: 'ویکی‌پدیا فارسی زنده (رایگان و بدون محدودیت سهمیه)',
    hint: 'مقالات واقعی ویکی‌پدیا فارسی را واکشی و با هوش مصنوعی رایگان یا موتور مستقیم به سوال چهارگزینه‌ای تبدیل می‌کند.',
  },
  {
    value: CurationMethod.GlobalTrivia,
    label: 'بانک جهانی Open Trivia & Trivia API',
    hint: 'سوالات دسته‌بندی‌شده بر اساس سختی را از دو پایگاه آزاد جهانی دریافت و با مدل رایگان به فارسی ترجمه می‌کند.',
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

export const CuratorHub: React.FC<CuratorHubProps> = ({
  meta,
  totalQuestions,
  onCurateFromWeb,
  onAddManualQuestions,
  onToggleAutoCurate,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<CuratorTab>('web');
  const [bannerLoadError, setBannerLoadError] = useState(false);

  // Multi-method web curation state
  const [curationMethod, setCurationMethod] = useState<CurationMethod>(
    CurationMethod.MultiModelAuto
  );
  const [webCategory, setWebCategory] = useState<QuestionCategory | 'ALL'>('ALL');
  const [webDifficulty, setWebDifficulty] = useState<DifficultyLevel | 'ALL'>('ALL');
  const [webTopic, setWebTopic] = useState('');
  const [webCount, setWebCount] = useState<number>(5);
  const [isCurating, setIsCurating] = useState(false);
  const [curateError, setCurateError] = useState<string | null>(null);
  const [curateResult, setCurateResult] = useState<{
    added: KnowledgeQuestion[];
    skippedDuplicates: number;
    groundingSources: Array<{title: string; uri: string}>;
  } | null>(null);

  // Manual entry state
  const [mCategory, setMCategory] = useState<QuestionCategory>(QuestionCategory.ScienceTech);
  const [mDifficulty, setMDifficulty] = useState<DifficultyLevel>(DifficultyLevel.Medium);
  const [mQuestionText, setMQuestionText] = useState('');
  const [mOptions, setMOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [mCorrectIndex, setMCorrectIndex] = useState<number>(0);
  const [mExplanation, setMExplanation] = useState('');
  const [mSourceName, setMSourceName] = useState('');
  const [mSourceUrl, setMSourceUrl] = useState('');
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
    <div className="mx-auto max-w-[1200px] px-6 py-8 space-y-8">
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
      <div className="flex items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-lg border border-[var(--border-hairline)] w-fit">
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
                  <option value="ALL">همه سطوح (متنوع)</option>
                  {Object.values(DifficultyLevel).map((d) => (
                    <option key={d} value={d}>
                      سطح {d}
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
              <div className="md:col-span-8">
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
                  تعداد سوال
                </label>
                <select
                  id="web-count"
                  value={webCount}
                  onChange={(e) => setWebCount(Number(e.target.value))}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value={3}>۳ سوال</option>
                  <option value={5}>۵ سوال</option>
                  <option value={8}>۸ سوال</option>
                </select>
              </div>

              <div className="md:col-span-2">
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
                    {curateResult.skippedDuplicates > 0
                      ? ` (${formatPersianNumber(curateResult.skippedDuplicates)} مورد تکراری حذف شد)`
                      : ''}
                    .
                  </span>
                </div>
              </div>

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
                  <div key={q.id} className="p-4 bg-[var(--bg-input)]">
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--accent-ink)]">{q.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>سطح {q.difficulty}</span>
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

      {activeTab === 'manual' && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 md:p-8 shadow-[var(--card-shadow)]">
          <form onSubmit={handleManualSubmit} className="space-y-5 max-w-3xl">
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
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  سطح سختی
                </label>
                <select
                  value={mDifficulty}
                  onChange={(e) => setMDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {Object.values(DifficultyLevel).map((d) => (
                    <option key={d} value={d}>
                      {d}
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
                  '"جغرافیا و ملل","پایتخت کشور ایسلند کدام شهر است؟","اسلو","ریکیاویک","هلسینکی","کپنهاگ",2,"ریکیاویک شمالی‌ترین پایتخت یک کشور مستقل در جهان است.","Encyclopaedia Britannica","https://www.britannica.com/place/Reykjavik","آسان"\n';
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
