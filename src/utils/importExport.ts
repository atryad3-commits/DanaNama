import {
  CURRENT_SCHEMA_VERSION,
  DifficultyLevel,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionMedia,
  QuestionOrigin,
  QuizSelectionMode,
} from '../types/knowledge';
import {
  addToDuplicateIndex,
  buildDuplicateIndex,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
  normalizePersianText,
  normalizeQuestionHash,
  toAsciiDigits,
} from './deduplication';
import {normalizeDifficultyLevel} from './difficulty';
import {sanitizeQuestionMedia} from './media';
import {
  computeBackupChecksum,
  normalizeQuestionCode,
  parseQuestionCodeNumber,
} from './questionCode';

export function sanitizeHttpUrl(rawUrl: string | null | undefined): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function formatPersianDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const date = new Date(iso);
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return iso;
  }
}

export function formatPersianNumber(n: number): string {
  return new Intl.NumberFormat('fa-IR').format(n);
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: string): string {
  // Neutralize spreadsheet formula triggers (=, +, -, @, tab, CR) on text cells
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  const cleaned = safe.replace(/"/g, '""');
  return `"${cleaned}"`;
}

export function questionsToCsv(questions: KnowledgeQuestion[]): string {
  const header = [
    'code',
    'category',
    'questionText',
    'option1',
    'option2',
    'option3',
    'option4',
    'correctIndex',
    'explanation',
    'sourceName',
    'sourceUrl',
    'difficulty',
    'formulaLatex',
    'imageUrl',
    'imageCaption',
    'chartJson',
    'shownCount',
    'answerCount',
  ];

  const rows = questions.map((q) => {
    const chartJson = q.media?.chart ? JSON.stringify(q.media.chart) : '';
    // Keep external http(s) URLs in CSV cells; omit huge inline base64 data URIs from CSV to keep Excel snappy
    const safeImageUrl =
      q.media?.imageUrl && !q.media.imageUrl.toLowerCase().startsWith('data:')
        ? sanitizeHttpUrl(q.media.imageUrl) || ''
        : '';

    return [
      escapeCsvCell(q.code || ''),
      escapeCsvCell(q.category),
      escapeCsvCell(q.questionText),
      escapeCsvCell(q.options[0]),
      escapeCsvCell(q.options[1]),
      escapeCsvCell(q.options[2]),
      escapeCsvCell(q.options[3]),
      String(q.correctIndex + 1),
      escapeCsvCell(q.explanation),
      escapeCsvCell(q.sourceName),
      escapeCsvCell(sanitizeHttpUrl(q.sourceUrl) || ''),
      escapeCsvCell(q.difficulty),
      escapeCsvCell(q.media?.formulaLatex || ''),
      escapeCsvCell(safeImageUrl),
      escapeCsvCell(q.media?.imageCaption || ''),
      escapeCsvCell(chartJson),
      String(q.shownCount),
      String(q.answerHistory.length),
    ];
  });

  // UTF-8 BOM for clean Persian rendering in Windows Excel
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function buildSampleCsvContent(): string {
  const header = [
    'code',
    'category',
    'questionText',
    'option1',
    'option2',
    'option3',
    'option4',
    'correctIndex',
    'explanation',
    'sourceName',
    'sourceUrl',
    'difficulty',
    'formulaLatex',
    'imageUrl',
    'imageCaption',
    'chartJson',
  ].join(',');

  const sampleChart = JSON.stringify({
    type: 'bar',
    title: 'تعداد قمرهای شناخته‌شده چند سیاره (نمونه)',
    points: [
      {label: 'زمین', value: 1},
      {label: 'مریخ', value: 2},
      {label: 'مشتری', value: 95},
      {label: 'زحل', value: 146},
    ],
  });

  const rows = [
    [
      '',
      'جغرافیا و ملل',
      'پایتخت کشور ایسلند کدام شهر است؟',
      'اسلو',
      'ریکیاویک',
      'هلسینکی',
      'کپنهاگ',
      '2',
      'ریکیاویک شمالی‌ترین پایتخت یک کشور مستقل در جهان است.',
      'Encyclopaedia Britannica',
      'https://www.britannica.com/place/Reykjavik',
      'سطح ۲',
      '',
      '',
      '',
      '',
    ],
    [
      '',
      'فیزیک و شیمی',
      'در رابطه هم‌ارزی جرم و انرژی اینشتین، کمیت c بیانگر چیست؟',
      'شتاب گرانش',
      'ثابت پلانک',
      'سرعت نور در خلأ',
      'بار الکترون',
      '3',
      'در رابطه معروف E = mc^2، نماد c برابر سرعت نور در خلأ است.',
      'NIST Reference',
      'https://physics.nist.gov',
      'سطح ۴',
      'E = m c^2',
      '',
      '',
      '',
    ],
    [
      '',
      'نجوم و فضا',
      'بر اساس نمودار مقایسه‌ای زیر، کدام سیاره بیشترین تعداد قمر شناخته‌شده را دارد؟',
      'زمین',
      'مریخ',
      'مشتری',
      'زحل',
      '4',
      'بر پایه آمار ارائه‌شده در نمودار، سیاره زحل بیشترین تعداد قمر شناخته‌شده را دارد.',
      'NASA Solar System',
      'https://science.nasa.gov/solar-system/',
      'سطح ۳',
      '',
      '',
      '',
      sampleChart,
    ],
  ];

  return (
    '\uFEFF' +
    [
      header,
      ...rows.map((r) => r.map((cell) => escapeCsvCell(cell)).join(',')),
    ].join('\n')
  );
}

export function buildSampleJsonContent(): string {
  const sample = [
    {
      code: '',
      category: QuestionCategory.Geography,
      difficulty: DifficultyLevel.Level2,
      questionText: 'پایتخت کشور ایسلند کدام شهر است؟',
      options: ['اسلو', 'ریکیاویک', 'هلسینکی', 'کپنهاگ'],
      correctIndex: 1,
      explanation: 'ریکیاویک شمالی‌ترین پایتخت یک کشور مستقل در جهان است.',
      sourceName: 'Encyclopaedia Britannica',
      sourceUrl: 'https://www.britannica.com/place/Reykjavik',
    },
    {
      code: '',
      category: QuestionCategory.PhysicsChemistry,
      difficulty: DifficultyLevel.Level6,
      questionText: 'در معادله گرمای ویژه، اگر جرم و اختلاف دما دو برابر شوند، گرمای مبادله‌شده چند برابر می‌شود؟',
      options: ['۲ برابر', '۳ برابر', '۴ برابر', 'تغییر نمی‌کند'],
      correctIndex: 2,
      explanation: 'با توجه به رابطه خطی Q = mcΔT، دو برابر شدن هم‌زمان m و ΔT گرما را ۴ برابر می‌کند.',
      sourceName: 'کتاب مبانی فیزیک',
      media: {
        formulaLatex: 'Q = m c \\Delta T',
      },
    },
    {
      code: '',
      category: QuestionCategory.MathLogic,
      difficulty: DifficultyLevel.Level7,
      questionText: 'با توجه به نمودار تابع نمایش‌داده‌شده، کمینه مقدار تابع در کدام نقطه رخ می‌دهد؟',
      options: ['x = -2', 'x = 0', 'x = 2', 'x = 4'],
      correctIndex: 1,
      explanation: 'تابع سهمی f(x) = x^2 - 1 در نقطه x = 0 دارای مقدار کمینه برابر 1- است.',
      sourceName: 'آرشیو تحلیلی دانانما',
      media: {
        formulaLatex: 'f(x) = x^2 - 1',
        chart: {
          type: 'function',
          title: 'نمودار تابع سهمی',
          xLabel: 'x',
          yLabel: 'f(x)',
          expression: 'x^2 - 1',
          xMin: -4,
          xMax: 4,
        },
      },
    },
  ];
  return JSON.stringify(sample, null, 2);
}

const CATEGORY_ALIASES: Array<{keywords: string[]; category: QuestionCategory}> = [
  {keywords: ['تاریخ', 'تمدن', 'باستان', 'history'], category: QuestionCategory.History},
  {keywords: ['علوم و فناوری', 'علم', 'دانش', 'science'], category: QuestionCategory.ScienceTech},
  {keywords: ['جغرافیا', 'ملل', 'کشور', 'پایتخت', 'geography'], category: QuestionCategory.Geography},
  {keywords: ['ادبیات', 'شعر', 'هنر', 'نقاشی', 'literature', 'art'], category: QuestionCategory.LiteratureArt},
  {keywords: ['نجوم', 'فضا', 'ستاره', 'سیاره', 'astronomy', 'space'], category: QuestionCategory.Astronomy},
  {keywords: ['طبیعت', 'زیست', 'جانور', 'گیاه', 'nature', 'bio'], category: QuestionCategory.NatureBiology},
  {keywords: ['اقتصاد', 'جامعه', 'بازار', 'economy', 'society'], category: QuestionCategory.EconomySociety},
  {keywords: ['ورزش', 'فرهنگ عمومی', 'فوتبال', 'المپیک', 'sport'], category: QuestionCategory.SportsCulture},
  {keywords: ['فیزیک', 'شیمی', 'physics', 'chemistry'], category: QuestionCategory.PhysicsChemistry},
  {keywords: ['پزشکی', 'سلامت', 'بهداشت', 'medicine', 'health'], category: QuestionCategory.MedicineHealth},
  {keywords: ['ریاضی', 'منطق', 'هندسه', 'جبر', 'math', 'logic'], category: QuestionCategory.MathLogic},
  {keywords: ['فناوری اطلاعات', 'کامپیوتر', 'رایانه', 'هوش مصنوعی', 'برنامه نویسی', 'software', 'ai', 'it'], category: QuestionCategory.DigitalAI},
  {keywords: ['سینما', 'موسیقی', 'فیلم', 'cinema', 'music'], category: QuestionCategory.CinemaMusic},
  {keywords: ['معماری', 'آثار تاریخی', 'بنا', 'architecture'], category: QuestionCategory.ArchitectureHeritage},
  {keywords: ['فلسفه', 'اندیشه', 'philosophy'], category: QuestionCategory.PhilosophyThought},
  {keywords: ['ایران شناسی', 'تمدن ایرانی', 'ایران', 'iran'], category: QuestionCategory.IranianStudies},
];

const NORMALIZED_CATEGORY_MAP = new Map<string, QuestionCategory>(
  Object.values(QuestionCategory).map((c) => [normalizePersianText(c), c])
);

export function resolveImportedCategory(raw: string): {
  category: QuestionCategory;
  warning?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      category: QuestionCategory.ScienceTech,
      warning: 'دسته‌بندی خالی بود؛ پیش‌فرض «علوم و فناوری» قرار گرفت.',
    };
  }
  const exactNorm = normalizePersianText(trimmed);
  const direct = NORMALIZED_CATEGORY_MAP.get(exactNorm);
  if (direct) return {category: direct};

  for (const entry of CATEGORY_ALIASES) {
    if (entry.keywords.some((kw) => exactNorm.includes(normalizePersianText(kw)))) {
      return {
        category: entry.category,
        warning: `دسته «${trimmed}» به «${entry.category}» نگاشت شد.`,
      };
    }
  }

  return {
    category: QuestionCategory.ScienceTech,
    warning: `دسته «${trimmed}» شناخته نشد؛ پیش‌فرض «علوم و فناوری» انتخاب شد.`,
  };
}

function detectCsvDelimiter(raw: string): string {
  const firstLines = raw.split(/\r?\n/).slice(0, 5).join('\n');
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLines.length; i += 1) {
    const ch = firstLines[i];
    if (ch === '"') {
      if (inQuotes && firstLines[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs > semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/**
 * Full RFC-4180 CSV parser supporting multi-line quoted cells, escaped quotes, and custom delimiters.
 */
function parseCsvRows(raw: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

export interface ParsedImportedDraft {
  rowNumber: number;
  input: NewQuestionInput;
  warnings: string[];
  errors: string[];
}

export type ImportRowStatus = 'READY' | 'SIMILAR' | 'DUPLICATE' | 'INVALID';

export interface ImportPreviewRow {
  rowNumber: number;
  input: NewQuestionInput;
  status: ImportRowStatus;
  selected: boolean;
  warnings: string[];
  errors: string[];
  duplicateSource?: 'bank' | 'file';
  matchedQuestionText?: string;
  similarityScore?: number;
  reason?: string;
}

export interface ImportAnalysisResult {
  rows: ImportPreviewRow[];
  counts: {
    total: number;
    ready: number;
    similar: number;
    duplicate: number;
    invalid: number;
  };
}

function parseCorrectIndex(raw: unknown, isCsvOneBased: boolean): {index: number; error?: string} {
  const str = toAsciiDigits(String(raw ?? '')).trim();
  if (!str) return {index: 0, error: 'شماره گزینه صحیح مشخص نشده است.'};
  const num = Number(str);
  if (!Number.isInteger(num)) {
    return {index: 0, error: `شماره گزینه صحیح نامعتبر است (${str}).`};
  }
  if (isCsvOneBased) {
    if (num >= 1 && num <= 4) return {index: num - 1};
    if (num === 0) return {index: 0};
    return {index: 0, error: `شماره گزینه صحیح باید بین ۱ تا ۴ باشد (${str}).`};
  }
  if (num >= 0 && num <= 3) return {index: num};
  if (num === 4) return {index: 3};
  return {index: 0, error: `اندیس گزینه صحیح باید بین ۰ تا ۳ باشد (${str}).`};
}

function parseOptionalChartJson(raw: unknown): {chart?: QuestionMedia['chart']; error?: string} {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'object') {
    return {chart: raw as QuestionMedia['chart']};
  }
  const trimmed = String(raw).trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') {
      return {error: 'ساختار JSON نمودار معتبر نیست.'};
    }
    return {chart: parsed as QuestionMedia['chart']};
  } catch {
    return {error: 'خطا در خواندن JSON نمودار.'};
  }
}

export function parseImportedQuestionsText(raw: string, fileName: string): {
  isBackupPayload: boolean;
  backupPayload?: KnowledgeBackupPayload;
  drafts: ParsedImportedDraft[];
  questions: NewQuestionInput[];
  detectedFormat: 'json' | 'csv' | 'backup';
  detectedDelimiter?: string;
} {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('فایل انتخاب‌شده خالی است.');
  }

  if (fileName.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('ساختار فایل JSON معتبر نیست؛ لطفاً نحو کاماها و کوتیشن‌ها را بررسی کنید.');
    }

    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'questions' in parsed &&
      Array.isArray((parsed as {questions: unknown}).questions) &&
      ('schemaVersion' in parsed || 'serverNodeId' in parsed)
    ) {
      const obj = parsed as Record<string, unknown>;
      const rawQuestions = obj.questions as KnowledgeQuestion[];
      const hasClientMeta = Boolean(obj.meta && typeof obj.meta === 'object');
      const schemaVersion =
        typeof obj.schemaVersion === 'number' ? obj.schemaVersion : CURRENT_SCHEMA_VERSION;
      const exportedAt =
        typeof obj.exportedAt === 'string'
          ? obj.exportedAt
          : typeof obj.createdAt === 'string'
            ? obj.createdAt
            : typeof obj.lastUpdatedAt === 'string'
              ? obj.lastUpdatedAt
              : new Date().toISOString();

      const backup: KnowledgeBackupPayload = hasClientMeta
        ? (parsed as KnowledgeBackupPayload)
        : {
            schemaVersion,
            exportedAt,
            appName: 'دانانما',
            source: obj.source === 'snapshot' ? 'snapshot' : 'server',
            checksum: typeof obj.checksum === 'string' ? obj.checksum : undefined,
            meta: {
              id: 'primary',
              schemaVersion,
              totalScore: 0,
              totalAnswered: 0,
              totalCorrect: 0,
              currentStreak: 0,
              bestStreak: 0,
              dailyGoal: 20,
              nextQuestionNumber:
                typeof obj.nextQuestionNumber === 'number' ? obj.nextQuestionNumber : 1,
              autoCurateEnabled: false,
              autoCurateIntervalHours: 24,
              lastAutoCurateAt: null,
              preferredMode: QuizSelectionMode.Random,
              deviceId:
                typeof obj.serverNodeId === 'string' ? obj.serverNodeId : 'server-snapshot',
              networkSyncUrl: '',
              autoNetworkSync: false,
              lastSyncedAt: null,
            },
            questions: rawQuestions,
          };

      return {
        isBackupPayload: true,
        backupPayload: backup,
        drafts: [],
        questions: [],
        detectedFormat: 'backup',
      };
    }

    const list = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          'questions' in parsed &&
          Array.isArray((parsed as {questions: unknown[]}).questions)
        ? (parsed as {questions: unknown[]}).questions
        : null;

    if (!list) {
      throw new Error('فرمت فایل JSON قابل شناسایی نیست (باید آرایه‌ای از سوالات باشد).');
    }

    const drafts: ParsedImportedDraft[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const warnings: string[] = [];
      const errors: string[] = [];

      if (!item || typeof item !== 'object') {
        drafts.push({
          rowNumber: i + 1,
          warnings,
          errors: ['ساختار این ردیف یک آبجکت JSON معتبر نیست.'],
          input: {
            category: QuestionCategory.ScienceTech,
            questionText: '',
            options: ['', '', '', ''],
            correctIndex: 0,
            explanation: '',
            sourceName: 'فایل JSON',
            difficulty: DifficultyLevel.Level5,
            origin: QuestionOrigin.Import,
          },
        });
        continue;
      }

      const obj = item as Record<string, unknown>;
      const qText = String(obj.questionText || obj.question || '').trim();
      const opts = Array.isArray(obj.options)
        ? obj.options.map((x) => String(x ?? '').trim())
        : [obj.option1, obj.option2, obj.option3, obj.option4].map((x) => String(x ?? '').trim());

      const paddedOptions: [string, string, string, string] = [
        opts[0] || '',
        opts[1] || '',
        opts[2] || '',
        opts[3] || '',
      ];

      if (qText.length < 5) {
        errors.push('متن سوال خالی است یا کمتر از ۵ نویسه دارد.');
      }
      if (opts.length !== 4 || paddedOptions.some((o) => !o)) {
        errors.push('هر چهار گزینه پاسخ باید تکمیل شده باشند.');
      } else if (hasDuplicateInternalOptions(paddedOptions)) {
        errors.push('دو یا چند گزینه درون این سوال تکراری هستند.');
      }

      const cRes = parseCorrectIndex(obj.correctIndex ?? obj.answerIndex ?? 0, false);
      if (cRes.error) errors.push(cRes.error);

      const catRes = resolveImportedCategory(String(obj.category || ''));
      if (catRes.warning) warnings.push(catRes.warning);

      const diffRaw = obj.difficulty;
      const difficulty = normalizeDifficultyLevel(diffRaw, DifficultyLevel.Level5);
      if (diffRaw !== undefined && String(diffRaw).trim() === '') {
        warnings.push('سطح سختی خالی بود؛ سطح ۵ در نظر گرفته شد.');
      }

      const chartRes = parseOptionalChartJson(
        (obj.media && typeof obj.media === 'object'
          ? (obj.media as Record<string, unknown>).chart
          : undefined) ??
          obj.chart ??
          obj.chartJson
      );
      if (chartRes.error) errors.push(chartRes.error);

      const mediaObj =
        obj.media && typeof obj.media === 'object'
          ? (obj.media as Record<string, unknown>)
          : undefined;

      const cleanMedia = sanitizeQuestionMedia({
        formulaLatex: mediaObj?.formulaLatex ?? obj.formulaLatex,
        imageUrl: mediaObj?.imageUrl ?? obj.imageUrl,
        imageCaption: mediaObj?.imageCaption ?? obj.imageCaption,
        chart: chartRes.chart,
      });

      const rawCode = typeof obj.code === 'string' ? normalizeQuestionCode(obj.code) : '';

      drafts.push({
        rowNumber: i + 1,
        warnings,
        errors,
        input: {
          code: rawCode || undefined,
          category: catRes.category,
          questionText: qText,
          options: paddedOptions,
          correctIndex: cRes.index,
          explanation: String(obj.explanation || 'از طریق ورود فایل JSON اضافه شده است.').trim(),
          sourceName: String(obj.sourceName || obj.source || 'فایل JSON کاربر').trim(),
          sourceUrl:
            typeof obj.sourceUrl === 'string' ? sanitizeHttpUrl(obj.sourceUrl) : undefined,
          difficulty,
          media: cleanMedia,
          origin: QuestionOrigin.Import,
        },
      });
    }

    if (drafts.length === 0) {
      throw new Error('هیچ سوالی در فایل JSON یافت نشد.');
    }

    return {
      isBackupPayload: false,
      drafts,
      questions: drafts.filter((d) => d.errors.length === 0).map((d) => d.input),
      detectedFormat: 'json',
    };
  }

  // RFC-4180 CSV / TSV parsing
  const delimiter = detectCsvDelimiter(trimmed);
  const rows = parseCsvRows(trimmed, delimiter);
  if (rows.length < 2) {
    throw new Error('فایل CSV باید شامل ردیف سرستون و حداقل یک ردیف سوال باشد.');
  }

  const headers = rows[0].map((h) => normalizePersianText(h));
  const drafts: ParsedImportedDraft[] = [];

  for (let i = 1; i < rows.length; i += 1) {
    const cols = rows[i];
    const warnings: string[] = [];
    const errors: string[] = [];

    const getCol = (names: string[], fallbackIdx: number) => {
      for (const n of names) {
        const target = normalizePersianText(n);
        const idx = headers.indexOf(target);
        if (idx !== -1 && cols[idx] !== undefined) return cols[idx];
      }
      return cols[fallbackIdx] ?? '';
    };

    const hasCodeCol = headers.includes('code') || headers.includes('کد') || headers.includes(normalizePersianText('کد سوال'));
    const colOffset = hasCodeCol ? 1 : 0;

    const getColWithOffset = (names: string[], legacyIdx: number) =>
      getCol(names, legacyIdx + colOffset);

    const rawCodeVal = hasCodeCol
      ? normalizeQuestionCode(getCol(['code', 'کد', 'کد سوال'], 0))
      : '';

    const qText = getColWithOffset(['questiontext', 'question', 'سوال', 'متن سوال'], 1).trim();
    const o1 = getColWithOffset(['option1', 'a', 'گزینه 1', 'گزینه۱'], 2).trim();
    const o2 = getColWithOffset(['option2', 'b', 'گزینه 2', 'گزینه۲'], 3).trim();
    const o3 = getColWithOffset(['option3', 'c', 'گزینه 3', 'گزینه۳'], 4).trim();
    const o4 = getColWithOffset(['option4', 'd', 'گزینه 4', 'گزینه۴'], 5).trim();
    const paddedOptions: [string, string, string, string] = [o1, o2, o3, o4];

    if (qText.length < 5) {
      errors.push('متن سوال خالی است یا کمتر از ۵ نویسه دارد.');
    }
    if (!o1 || !o2 || !o3 || !o4) {
      errors.push('هر چهار گزینه پاسخ باید تکمیل شده باشند.');
    } else if (hasDuplicateInternalOptions(paddedOptions)) {
      errors.push('دو یا چند گزینه درون این سوال تکراری هستند.');
    }

    const cRes = parseCorrectIndex(
      getColWithOffset(['correctindex', 'correct', 'پاسخ', 'پاسخ صحیح'], 6),
      true
    );
    if (cRes.error) errors.push(cRes.error);

    const catRaw = getColWithOffset(['category', 'دسته', 'دسته‌بندی', 'دسته بندی'], 0).trim();
    const catRes = resolveImportedCategory(catRaw);
    if (catRes.warning) warnings.push(catRes.warning);

    const diffRaw = getColWithOffset(['difficulty', 'سطح', 'سطح سختی'], 10).trim();
    const difficulty = normalizeDifficultyLevel(diffRaw, DifficultyLevel.Level5);
    if (!diffRaw) {
      warnings.push('سطح سختی خالی بود؛ سطح ۵ در نظر گرفته شد.');
    }

    const formulaLatex = getColWithOffset(['formulalatex', 'formula', 'فرمول'], 11).trim();
    const imageUrl = getColWithOffset(['imageurl', 'image', 'تصویر', 'شکل', 'لینک تصویر'], 12).trim();
    const imageCaption = getColWithOffset(['imagecaption', 'caption', 'توضیح تصویر', 'کپشن'], 13).trim();
    const chartJsonRaw = getColWithOffset(['chartjson', 'chart', 'نمودار'], 14).trim();

    const chartRes = parseOptionalChartJson(chartJsonRaw);
    if (chartRes.error) errors.push(chartRes.error);

    const cleanMedia = sanitizeQuestionMedia({
      formulaLatex: formulaLatex || undefined,
      imageUrl: imageUrl || undefined,
      imageCaption: imageCaption || undefined,
      chart: chartRes.chart,
    });

    if (imageUrl && !cleanMedia?.imageUrl) {
      warnings.push('آدرس تصویر نامعتبر بود و نادیده گرفته شد.');
    }

    drafts.push({
      rowNumber: i + 1,
      warnings,
      errors,
      input: {
        code: rawCodeVal || undefined,
        category: catRes.category,
        questionText: qText,
        options: paddedOptions,
        correctIndex: cRes.index,
        explanation:
          getColWithOffset(['explanation', 'توضیح', 'توضیح پاسخ'], 7).trim() ||
          'از فایل CSV وارد شده است.',
        sourceName:
          getColWithOffset(['sourcename', 'source', 'منبع', 'نام منبع'], 8).trim() ||
          'فایل CSV کاربر',
        sourceUrl: sanitizeHttpUrl(getColWithOffset(['sourceurl', 'url', 'آدرس منبع'], 9)),
        difficulty,
        media: cleanMedia,
        origin: QuestionOrigin.Import,
      },
    });
  }

  if (drafts.length === 0) {
    throw new Error('هیچ ردیف سوالی در فایل CSV یافت نشد.');
  }

  return {
    isBackupPayload: false,
    drafts,
    questions: drafts.filter((d) => d.errors.length === 0).map((d) => d.input),
    detectedFormat: 'csv',
    detectedDelimiter: delimiter,
  };
}

/**
 * Evaluates parsed import drafts against both the existing database AND earlier rows in the same file.
 */
export function analyzeImportedDrafts(
  drafts: ParsedImportedDraft[],
  existingQuestions: KnowledgeQuestion[]
): ImportAnalysisResult {
  const bankIndex = buildDuplicateIndex(existingQuestions);
  const fileIndex = buildDuplicateIndex<ParsedImportedDraft['input']>([]);

  const rows: ImportPreviewRow[] = [];
  let ready = 0;
  let similar = 0;
  let duplicate = 0;
  let invalid = 0;

  for (const draft of drafts) {
    if (draft.errors.length > 0) {
      invalid += 1;
      rows.push({
        rowNumber: draft.rowNumber,
        input: draft.input,
        status: 'INVALID',
        selected: false,
        warnings: draft.warnings,
        errors: draft.errors,
        reason: draft.errors[0],
      });
      continue;
    }

    const bankMatch = findDuplicateInIndex(draft.input, bankIndex);
    const fileMatch =
      bankMatch.kind === 'exact' ? null : findDuplicateInIndex(draft.input, fileIndex);

    const bestIsFile =
      fileMatch &&
      fileMatch.kind !== 'none' &&
      (bankMatch.kind === 'none' ||
        (fileMatch.kind === 'exact' && bankMatch.kind !== 'exact') ||
        fileMatch.score > bankMatch.score);

    const activeMatch = bestIsFile ? fileMatch : bankMatch;
    const matchSource: 'bank' | 'file' | undefined =
      activeMatch && activeMatch.kind !== 'none' ? (bestIsFile ? 'file' : 'bank') : undefined;

    if (activeMatch && activeMatch.kind === 'exact') {
      duplicate += 1;
      rows.push({
        rowNumber: draft.rowNumber,
        input: draft.input,
        status: 'DUPLICATE',
        selected: false,
        warnings: draft.warnings,
        errors: [],
        duplicateSource: matchSource,
        matchedQuestionText: activeMatch.matchedItem?.questionText,
        similarityScore: activeMatch.score,
        reason:
          matchSource === 'file'
            ? 'تکراری با یکی از ردیف‌های قبلی همین فایل'
            : activeMatch.reason || 'تکراری دقیق با سوال موجود در بانک',
      });
      continue;
    }

    addToDuplicateIndex(fileIndex, draft.input);

    if (activeMatch && activeMatch.kind === 'similar') {
      similar += 1;
      rows.push({
        rowNumber: draft.rowNumber,
        input: draft.input,
        status: 'SIMILAR',
        selected: false, // Safer default: user explicitly opts in after reviewing
        warnings: draft.warnings,
        errors: [],
        duplicateSource: matchSource,
        matchedQuestionText: activeMatch.matchedItem?.questionText,
        similarityScore: activeMatch.score,
        reason:
          matchSource === 'file'
            ? `مشابه با ردیف قبلی همین فایل (${formatPersianNumber(Math.round(activeMatch.score * 100))}٪)`
            : `${activeMatch.reason} (${formatPersianNumber(Math.round(activeMatch.score * 100))}٪)`,
      });
      continue;
    }

    ready += 1;
    rows.push({
      rowNumber: draft.rowNumber,
      input: draft.input,
      status: 'READY',
      selected: true,
      warnings: draft.warnings,
      errors: [],
    });
  }

  return {
    rows,
    counts: {
      total: drafts.length,
      ready,
      similar,
      duplicate,
      invalid,
    },
  };
}

export interface BackupPreviewAnalysis {
  schemaVersion: number;
  exportedAt: string;
  source: 'client' | 'server' | 'snapshot';
  deviceId: string;
  totalQuestions: number;
  activeQuestions: number;
  deletedQuestions: number;
  mediaCount: number;
  codeRange: {min: string; max: string} | null;
  newCount: number;
  mergeCount: number;
  conflictCodeCount: number;
  profileCount: number;
  profileHistoryCount: number;
  examSessionCount: number;
  checksumStatus: 'valid' | 'mismatch' | 'missing';
  warnings: string[];
}

export function analyzeBackupPayload(
  payload: KnowledgeBackupPayload,
  existingQuestions: KnowledgeQuestion[]
): BackupPreviewAnalysis {
  const warnings: string[] = [];
  const items = Array.isArray(payload.questions) ? payload.questions : [];

  const existingIds = new Set<string>();
  const existingHashes = new Set<string>();
  const existingCodes = new Set<string>();
  for (const q of existingQuestions) {
    existingIds.add(q.id);
    existingHashes.add(q.hash);
    if (q.code) existingCodes.add(q.code);
  }

  let activeQuestions = 0;
  let deletedQuestions = 0;
  let mediaCount = 0;
  let newCount = 0;
  let mergeCount = 0;
  let conflictCodeCount = 0;
  let minNum = Infinity;
  let maxNum = -1;
  let minCode = '';
  let maxCode = '';

  for (const q of items) {
    if (!q || typeof q !== 'object') continue;
    if (q.deletedAt) deletedQuestions += 1;
    else activeQuestions += 1;

    if (q.media && (q.media.formulaLatex || q.media.imageUrl || q.media.chart)) {
      mediaCount += 1;
    }

    const normCode = normalizeQuestionCode(q.code);
    if (normCode) {
      const n = parseQuestionCodeNumber(normCode);
      if (n !== null) {
        if (n < minNum) {
          minNum = n;
          minCode = normCode;
        }
        if (n > maxNum) {
          maxNum = n;
          maxCode = normCode;
        }
      }
    }

    const hash = q.hash || normalizeQuestionHash(q.questionText || '');
    const isMatch = existingIds.has(q.id) || existingHashes.has(hash);
    if (isMatch) {
      mergeCount += 1;
    } else {
      newCount += 1;
      if (normCode && existingCodes.has(normCode)) {
        conflictCodeCount += 1;
      }
    }
  }

  let checksumStatus: 'valid' | 'mismatch' | 'missing' = 'missing';
  if (typeof payload.checksum === 'string' && payload.checksum.trim()) {
    const computed = computeBackupChecksum(
      items,
      payload.schemaVersion ?? CURRENT_SCHEMA_VERSION
    );
    checksumStatus = computed === payload.checksum.trim() ? 'valid' : 'mismatch';
    if (checksumStatus === 'mismatch') {
      warnings.push('کد کنترلی (Checksum) فایل با محتوای سوالات مطابقت ندارد؛ احتمال دستکاری یا ناقص بودن فایل وجود دارد.');
    }
  } else {
    warnings.push('این فایل فاقد کد کنترلی یکپارچگی است (احتمالاً از نسخه قدیمی‌تر یا خروجی سرور ساخته شده).');
  }

  if (payload.schemaVersion < CURRENT_SCHEMA_VERSION) {
    warnings.push(
      `نسخه اسکیما این پشتیبان قدیمی‌تر است (v${payload.schemaVersion}) و هنگام بازیابی به‌صورت خودکار به v${CURRENT_SCHEMA_VERSION} ارتقا داده می‌شود.`
    );
  }
  if (conflictCodeCount > 0) {
    warnings.push(
      `${formatPersianNumber(conflictCodeCount)} سوال جدید دارای کد اختصاصی تکراری با سوالات فعلی هستند؛ در حالت ادغام کد جدید تخصیص می‌یابد.`
    );
  }
  if (items.length === 0) {
    warnings.push('هیچ سوالی در این فایل پشتیبان وجود ندارد.');
  }

  const profileCount = Array.isArray(payload.profiles) ? payload.profiles.length : 0;
  const profileHistoryCount = Array.isArray(payload.profileHistory)
    ? payload.profileHistory.length
    : 0;
  const examSessionCount = Array.isArray(payload.examSessions) ? payload.examSessions.length : 0;

  return {
    schemaVersion: payload.schemaVersion ?? 1,
    exportedAt: payload.exportedAt || '',
    source: payload.source ?? 'client',
    deviceId: payload.meta?.deviceId || 'نامشخص',
    totalQuestions: items.length,
    activeQuestions,
    deletedQuestions,
    mediaCount,
    codeRange: minCode && maxCode ? {min: minCode, max: maxCode} : null,
    newCount,
    mergeCount,
    conflictCodeCount,
    profileCount,
    profileHistoryCount,
    examSessionCount,
    checksumStatus,
    warnings,
  };
}

