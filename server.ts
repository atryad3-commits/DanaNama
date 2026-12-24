import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import {randomInt, timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'url';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import {
  createServerBackup,
  deleteServerBackup,
  exchangeServerSync,
  exportServerSnapshot,
  getServerSyncInfo,
  listServerBackups,
  readServerBackupFile,
  restoreServerBackup,
} from './serverSyncStore';
import {
  addToDuplicateIndex,
  buildDuplicateIndex,
  DuplicateCandidateInput,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
  normalizeQuestionHash,
} from './src/utils/deduplication';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const CATEGORIES = [
  'تاریخ و تمدن',
  'علوم و فناوری',
  'جغرافیا و ملل',
  'ادبیات و هنر',
  'نجوم و فضا',
  'طبیعت و زیست‌شناسی',
  'اقتصاد و جامعه',
  'ورزش و فرهنگ عمومی',
  'فیزیک و شیمی',
  'پزشکی و سلامت',
  'ریاضیات و منطق',
  'فناوری اطلاعات و هوش مصنوعی',
  'سینما و موسیقی',
  'معماری و آثار تاریخی',
  'فلسفه و اندیشه',
  'ایران‌شناسی و تمدن ایرانی',
] as const;

const DIFFICULTIES = [
  'سطح ۱',
  'سطح ۲',
  'سطح ۳',
  'سطح ۴',
  'سطح ۵',
  'سطح ۶',
  'سطح ۷',
  'سطح ۸',
  'سطح ۹',
  'سطح ۱۰',
] as const;

function normalizeServerSideDifficulty(raw: unknown, fallback = 'سطح ۵'): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const idx = Math.min(10, Math.max(1, Math.round(raw))) - 1;
    return DIFFICULTIES[idx];
  }
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (DIFFICULTIES.includes(trimmed as (typeof DIFFICULTIES)[number])) return trimmed;
  const lower = trimmed.toLowerCase();
  if (lower === 'آسان' || lower === 'easy') return 'سطح ۲';
  if (lower === 'متوسط' || lower === 'medium') return 'سطح ۵';
  if (lower === 'دشوار' || lower === 'سخت' || lower === 'hard') return 'سطح ۸';
  const ascii = lower.replace(/[۰-۹٠-٩]/g, (c) => {
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const pIdx = persian.indexOf(c);
    if (pIdx !== -1) return String(pIdx);
    const aIdx = arabic.indexOf(c);
    if (aIdx !== -1) return String(aIdx);
    return c;
  });
  const m = ascii.match(/\b(10|[1-9])\b/);
  if (m) return DIFFICULTIES[Number(m[1]) - 1];
  return fallback;
}

function getDifficultyTierNumber(diff: string): number {
  const norm = normalizeServerSideDifficulty(diff);
  const idx = DIFFICULTIES.indexOf(norm as (typeof DIFFICULTIES)[number]);
  return idx >= 0 ? idx + 1 : 5;
}

interface CuratedQuestionOut {
  category: string;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  sourceUrl?: string;
  curatedBy: string;
  difficulty: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('کلید سرویس هوش مصنوعی (GEMINI_API_KEY) در تنظیمات سرور پیکربندی نشده است.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function shuffleOptions(
  options: [string, string, string, string],
  correctIndex: number
): {options: [string, string, string, string]; correctIndex: number} {
  const tagged = options.map((text, idx) => ({text, isCorrect: idx === correctIndex}));
  for (let i = tagged.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const tmp = tagged[i];
    tagged[i] = tagged[j];
    tagged[j] = tmp;
  }
  const nextIdx = tagged.findIndex((t) => t.isCorrect);
  return {
    options: [tagged[0].text, tagged[1].text, tagged[2].text, tagged[3].text],
    correctIndex: nextIdx >= 0 ? nextIdx : 0,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return JSON.parse(jsonSlice) as Record<string, unknown>;
}

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
}

function normalizeQuestionHashServer(questionText: string): string {
  return normalizeQuestionHash(questionText);
}

function sanitizeServerHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 8500
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, items.length));

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({length: workerCount}, () => runWorker()));
  return results;
}

function deduplicateQuestions(
  candidates: CuratedQuestionOut[],
  excludeHashSet: Set<string>,
  limit: number,
  excludeHints: string[] = []
): {items: CuratedQuestionOut[]; filteredCount: number} {
  const items: CuratedQuestionOut[] = [];
  const seen = new Set<string>(excludeHashSet);
  const dupIndex = buildDuplicateIndex<DuplicateCandidateInput>(
    excludeHints
      .map((text, idx) => ({id: `hint_${idx}`, questionText: text}))
      .filter((x) => Boolean(x.questionText?.trim()))
  );
  let filteredCount = 0;

  for (const q of candidates) {
    if (hasDuplicateInternalOptions(q.options)) {
      filteredCount += 1;
      continue;
    }
    const hash = normalizeQuestionHashServer(q.questionText);
    if (!hash || seen.has(hash)) {
      filteredCount += 1;
      continue;
    }
    const fuzzyMatch = findDuplicateInIndex(
      {questionText: q.questionText, options: q.options, correctIndex: q.correctIndex},
      dupIndex
    );
    if (fuzzyMatch.kind !== 'none') {
      filteredCount += 1;
      continue;
    }
    seen.add(hash);
    addToDuplicateIndex(dupIndex, {
      questionText: q.questionText,
      options: q.options,
      correctIndex: q.correctIndex,
    });
    items.push(q);
    if (items.length >= limit) break;
  }

  return {items, filteredCount};
}

function normalizeModelQuestions(
  rawList: unknown,
  requestedCategory: string,
  requestedDifficulty: string,
  curatedByLabel: string,
  fallbackSources: Array<{title: string; uri: string}> = []
): CuratedQuestionOut[] {
  if (!Array.isArray(rawList)) return [];
  const results: CuratedQuestionOut[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const qText = typeof q.questionText === 'string' ? q.questionText.trim() : '';
    const opts = Array.isArray(q.options)
      ? q.options.map((o) => String(o).trim()).filter(Boolean)
      : [];
    if (qText.length < 8 || opts.length !== 4) continue;
    if (new Set(opts.map((o) => o.toLowerCase())).size < 4) continue;

    const rawIdx = typeof q.correctIndex === 'number' ? Math.trunc(q.correctIndex) : 0;
    const safeIdx = rawIdx >= 0 && rawIdx <= 3 ? rawIdx : 0;

    const shuffled = shuffleOptions(
      [opts[0], opts[1], opts[2], opts[3]],
      safeIdx
    );

    const cat = CATEGORIES.includes(q.category as (typeof CATEGORIES)[number])
      ? String(q.category)
      : requestedCategory !== 'ALL' && CATEGORIES.includes(requestedCategory as (typeof CATEGORIES)[number])
        ? requestedCategory
        : CATEGORIES[1];

    const fallbackDiff =
      requestedDifficulty !== 'ALL'
        ? normalizeServerSideDifficulty(requestedDifficulty)
        : 'سطح ۵';
    const diff = normalizeServerSideDifficulty(q.difficulty, fallbackDiff);

    const srcUrl =
      sanitizeServerHttpUrl(q.sourceUrl) ?? sanitizeServerHttpUrl(fallbackSources[0]?.uri);

    results.push({
      category: cat,
      questionText: qText,
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation:
        typeof q.explanation === 'string' && q.explanation.trim().length > 0
          ? q.explanation.trim()
          : 'توضیح تکمیلی برای این سوال ثبت شده است.',
      sourceName:
        typeof q.sourceName === 'string' && q.sourceName.trim().length > 0
          ? q.sourceName.trim()
          : fallbackSources[0]?.title || 'منابع دانشنامه‌ای وب',
      sourceUrl: srcUrl,
      curatedBy: curatedByLabel,
      difficulty: diff,
    });
  }

  return results;
}

// Method 1: Free model gemini-4-hydrogen + Google Search Grounding (auto-chunks > 10 in parallel)
async function curateWithGeminiHydrogenSearchSingle(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  angleHint?: string;
}) {
  const ai = getAiClient();
  const targetCategory =
    params.category === 'ALL'
      ? 'موضوعات متنوع اطلاعات عمومی (تاریخ، علوم، جغرافیا، ادبیات، نجوم، طبیعت، اقتصاد و ورزش)'
      : params.category;

  const diffClause =
    params.difficulty !== 'ALL'
      ? `تمامی سوالات باید در سطح سختی «${normalizeServerSideDifficulty(params.difficulty)}» (از مقیاس ۱ تا ۱۰) طراحی شوند.`
      : 'سوالات را در سطوح متنوع از ۱ تا ۱۰ («سطح ۱» بسیار ساده تا «سطح ۱۰» فوق‌تخصصی) طراحی و دسته‌بندی کن.';

  const topicClause = params.topic?.trim()
    ? `با تمرکز بر محور: «${params.topic.trim()}»`
    : 'از حوزه‌های جذاب و مستند دانش عمومی';

  const angleClause = params.angleHint ? `\n${params.angleHint}` : '';

  const excludeSection =
    params.excludeHints && params.excludeHints.length > 0
      ? `\nاز تکرار سوالات مشابه موارد زیر پرهیز کن:\n- ${params.excludeHints.slice(0, 30).join('\n- ')}`
      : '';

  const prompt = `با جستجو در منابع معتبر وب، دقیقاً ${params.count} سوال چهارگزینه‌ای اطلاعات عمومی در دسته «${targetCategory}» ${topicClause} طراحی کن.
${diffClause}${angleClause}
خروجی را فقط به‌صورت یک JSON معتبر با ساختار زیر برگردان (بدون هیچ متن اضافه‌ای خارج از JSON):
{
  "questions": [
    {
      "category": "یکی از: ${CATEGORIES.join(' | ')}",
      "questionText": "متن کامل سوال به فارسی",
      "options": ["گزینه ۱", "گزینه ۲", "گزینه ۳", "گزینه ۴"],
      "correctIndex": 0,
      "explanation": "توضیح دانشنامه‌ای کوتاه در ۲ جمله",
      "sourceName": "نام منبع معتبر",
      "sourceUrl": "آدرس اینترنتی منبع",
      "difficulty": "یکی از ۱۰ سطح: سطح ۱ | سطح ۲ | سطح ۳ | سطح ۴ | سطح ۵ | سطح ۶ | سطح ۷ | سطح ۸ | سطح ۹ | سطح ۱۰"
    }
  ]
}
نکته مهم: جایگاه گزینه صحیح (correctIndex بین 0 تا 3) را میان سوالات مختلف به‌صورت تصادفی تغییر بده و همیشه در خانه 0 نگذار.${excludeSection}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'تو یک سردبیر دانشنامه فارسی هستی. فقط JSON معتبر برگردان و حقایق را با جستجوی وب راستی‌آزمایی کن.',
      tools: [{googleSearch: {}}],
      thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
    },
  });

  const rawText = response.text?.trim() || '';
  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const groundingSources = rawChunks
    .map((c) => ({title: c.web?.title?.trim() || '', uri: c.web?.uri?.trim() || ''}))
    .filter((s) => /^https?:\/\//i.test(s.uri));

  const parsed = extractJsonObject(rawText);
  const questions = normalizeModelQuestions(
    parsed.questions,
    params.category,
    params.difficulty,
    'Gemini 4 Hydrogen + جستجوی وب',
    groundingSources
  );

  if (questions.length === 0) {
    throw new Error('سوال معتبری از جستجوی وب استخراج نشد.');
  }

  return {questions, groundingSources: groundingSources.slice(0, 8), usedMethod: 'gemini-hydrogen-search'};
}

async function curateWithGeminiHydrogenSearch(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
}) {
  if (params.count <= 10) {
    return curateWithGeminiHydrogenSearchSingle(params);
  }
  const firstCount = Math.ceil(params.count / 2);
  const secondCount = params.count - firstCount;
  const settled = await Promise.allSettled([
    curateWithGeminiHydrogenSearchSingle({
      ...params,
      count: firstCount,
      angleHint: 'بخش اول: پرسش‌های کلیدی، تاریخی و مفهومی.',
    }),
    curateWithGeminiHydrogenSearchSingle({
      ...params,
      count: secondCount,
      angleHint: 'بخش دوم: رکوردها، دانستنی‌های کمتر شنیده‌شده و پرسش‌های کاربردی متفاوت از بخش اول.',
    }),
  ]);

  const merged: CuratedQuestionOut[] = [];
  const sources: Array<{title: string; uri: string}> = [];
  let firstError: unknown;

  for (const res of settled) {
    if (res.status === 'fulfilled') {
      merged.push(...res.value.questions);
      sources.push(...res.value.groundingSources);
    } else if (!firstError) {
      firstError = res.reason;
    }
  }

  if (merged.length === 0) {
    throw firstError ?? new Error('سوال معتبری از جستجوی وب استخراج نشد.');
  }

  return {
    questions: merged,
    groundingSources: sources.slice(0, 10),
    usedMethod: 'gemini-hydrogen-search',
  };
}

// Method 2: Free model gemini-3.5-flash-lite (separate free quota, structured schema, auto-chunks > 12)
async function curateWithGeminiFlashLiteSingle(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  contextNotes?: string;
  contextSources?: Array<{title: string; uri: string}>;
  modelLabel?: string;
  angleHint?: string;
}) {
  const ai = getAiClient();
  const targetCategory =
    params.category === 'ALL'
      ? 'موضوعات متنوع اطلاعات عمومی (تاریخ، علوم، جغرافیا، ادبیات، نجوم، طبیعت، اقتصاد و ورزش)'
      : params.category;

  const diffClause =
    params.difficulty !== 'ALL'
      ? `سطح سختی همه سوالات حتماً «${normalizeServerSideDifficulty(params.difficulty)}» (از مقیاس ۱ تا ۱۰) باشد.`
      : 'سوالات در مقیاس ۱۰ سطحی سختی («سطح ۱» بسیار ساده تا «سطح ۱۰» فوق‌تخصصی) دسته‌بندی شوند و تنوع سطح داشته باشند.';

  const topicClause = params.topic?.trim() ? `با محوریت «${params.topic.trim()}»` : '';
  const angleClause = params.angleHint ? `\n${params.angleHint}` : '';
  const excludeSection =
    params.excludeHints && params.excludeHints.length > 0
      ? `\nسوالات تکراری با این فهرست نساز:\n- ${params.excludeHints.slice(0, 35).join('\n- ')}`
      : '';

  const contextBlock = params.contextNotes
    ? `\nبر اساس این اطلاعات مستندِ گردآوری‌شده سوالات را طراحی کن:\n${params.contextNotes}`
    : '';

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: `دقیقاً ${params.count} سوال چهارگزینه‌ای دقیق، مستند و جذاب اطلاعات عمومی به فارسی برای دسته «${targetCategory}» ${topicClause} بساز.
${diffClause}${angleClause}
مقدار difficulty برای هر سوال باید دقیقاً یکی از «سطح ۱» تا «سطح ۱۰» باشد.
هر سوال ۴ گزینه متمایز، یک پاسخ صحیح قطعی (correctIndex بین 0 تا 3 با پراکندگی تصادفی بین 0، 1، 2 و 3)، توضیح دانشنامه‌ای کوتاه و نام منبع معتبر علمی/تاریخی داشته باشد.${contextBlock}${excludeSection}`,
    config: {
      systemInstruction:
        'تو طراح آزمون اطلاعات عمومی و سردبیر دانشنامه فارسی هستی. تمامی گزینه‌های انحرافی باید معقول و هم‌سطح باشند و موقعیت پاسخ صحیح بین گزینه‌ها متنوع باشد.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: {type: Type.STRING},
                questionText: {type: Type.STRING},
                options: {type: Type.ARRAY, items: {type: Type.STRING}},
                correctIndex: {type: Type.INTEGER},
                explanation: {type: Type.STRING},
                sourceName: {type: Type.STRING},
                sourceUrl: {type: Type.STRING},
                difficulty: {type: Type.STRING},
              },
              required: [
                'category',
                'questionText',
                'options',
                'correctIndex',
                'explanation',
                'sourceName',
                'difficulty',
              ],
            },
          },
        },
        required: ['questions'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {questions?: unknown};
  const questions = normalizeModelQuestions(
    parsed.questions,
    params.category,
    params.difficulty,
    params.modelLabel || 'Gemini 3.5 Flash Lite',
    params.contextSources ?? []
  );

  if (questions.length === 0) {
    throw new Error('پاسخ مدل ساختار معتبری نداشت.');
  }

  return {
    questions,
    groundingSources: params.contextSources ?? [],
    usedMethod: 'gemini-flash-lite',
  };
}

async function curateWithGeminiFlashLite(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  contextNotes?: string;
  contextSources?: Array<{title: string; uri: string}>;
  modelLabel?: string;
}) {
  if (params.count <= 12 || params.contextNotes) {
    return curateWithGeminiFlashLiteSingle(params);
  }
  const firstCount = Math.ceil(params.count / 2);
  const secondCount = params.count - firstCount;
  const settled = await Promise.allSettled([
    curateWithGeminiFlashLiteSingle({
      ...params,
      count: firstCount,
      angleHint: 'بخش اول: سوالات بنیادین، جغرافیایی، علمی و تاریخی سرشناس.',
    }),
    curateWithGeminiFlashLiteSingle({
      ...params,
      count: secondCount,
      angleHint: 'بخش دوم: دانستنی‌های عمیق‌تر، کشفیات علمی، هنر، ادبیات و پدیده‌های خاص.',
    }),
  ]);

  const merged: CuratedQuestionOut[] = [];
  let firstError: unknown;
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      merged.push(...res.value.questions);
    } else if (!firstError) {
      firstError = res.reason;
    }
  }

  if (merged.length === 0) {
    throw firstError ?? new Error('پاسخ مدل ساختار معتبری نداشت.');
  }

  return {
    questions: merged,
    groundingSources: params.contextSources ?? [],
    usedMethod: 'gemini-flash-lite',
  };
}

// Method 3: Live Persian Wikipedia (fa.wikipedia.org) — parallelized & category-aware!
interface WikiSummary {
  title: string;
  extract: string;
  url: string;
  inferredCategory: string;
}

const CATEGORY_WIKI_KEYWORDS: Record<string, string[]> = {
  'تاریخ و تمدن': ['تاریخ ایران', 'تمدن باستان', 'هخامنشیان', 'ساسانیان', 'جنگ جهانی', 'امپراتوری', 'انقلاب صنعتی', 'تاریخ جهان', 'باستان‌شناسی'],
  'علوم و فناوری': ['اختراع', 'مهندسی', 'الکتریسیته', 'انرژی تجدیدپذیر', 'ابزار علمی', 'دانشمندان', 'فناوری'],
  'جغرافیا و ملل': ['پایتخت', 'رشته‌کوه', 'رودخانه', 'اقیانوس', 'کشور', 'جزیره', 'بیابان', 'تنگه', 'دریاچه'],
  'ادبیات و هنر': ['شاعر ایرانی', 'ادبیات فارسی', 'رمان', 'نقاشی', 'شاهنامه', 'ادبیات جهان', 'خوشنویسی'],
  'نجوم و فضا': ['سیاره', 'کهکشان', 'ستاره‌شناسی', 'تلسکوپ', 'منظومه شمسی', 'فضانوردی', 'سیاه‌چاله', 'ستاره'],
  'طبیعت و زیست‌شناسی': ['جانوران', 'گیاهان', 'بوم‌شناسی', 'پستانداران', 'پرندگان', 'زیست‌شناسی', 'اقلیم', 'جنگل', 'اقیانوس‌شناسی'],
  'اقتصاد و جامعه': ['اقتصاد', 'بازار مالی', 'حقوق بین‌الملل', 'جامعه‌شناسی', 'تجارت', 'ارز', 'بانکداری', 'جمعیت‌شناسی'],
  'ورزش و فرهنگ عمومی': ['المپیک', 'فوتبال', 'شطرنج', 'کشتی', 'آیین‌های ایرانی', 'ورزش', 'جشنواره', 'میراث فرهنگی'],
  'فیزیک و شیمی': ['فیزیک کوانتوم', 'جدول تناوبی', 'شیمی آلی', 'ترمودینامیک', 'الکترومغناطیس', 'عنصر شیمیایی', 'نسبیت'],
  'پزشکی و سلامت': ['پزشکی', 'کالبدشناسی', 'ویتامین', 'واکسن', 'آنتی‌بیوتیک', 'قلب و عروق', 'تغذیه', 'سلول بنیادی'],
  'ریاضیات و منطق': ['ریاضیات', 'هندسه', 'نظریه اعداد', 'جبر', 'آمار و احتمال', 'عدد اول', 'منطق ریاضی', 'حساب دیفرانسیل'],
  'فناوری اطلاعات و هوش مصنوعی': ['هوش مصنوعی', 'یادگیری ماشین', 'الگوریتم', 'شبکه رایانه‌ای', 'اینترنت', 'سیستم‌عامل', 'رمزنگاری', 'رایانش'],
  'سینما و موسیقی': ['سینما', 'موسیقی کلاسیک', 'موسیقی سنتی ایرانی', 'جشنواره فیلم', 'آهنگساز', 'کارگردان', 'ساز موسیقی', 'اسکار'],
  'معماری و آثار تاریخی': ['معماری ایرانی', 'میراث جهانی یونسکو', 'بنای تاریخی', 'تخت جمشید', 'مسجد تاریخی', 'قلعه', 'معماری اسلامی'],
  'فلسفه و اندیشه': ['فلسفه', 'فلسفه اسلامی', 'منطق', 'حکمت متعالیه', 'فیلسوف', 'اخلاق', 'معرفت‌شناسی', 'افلاطون'],
  'ایران‌شناسی و تمدن ایرانی': ['تمدن ایرانی', 'قنات', 'ایران باستان', 'نوروز', 'مشاهیر ایران', 'فرهنگ ایران', 'کتیبه بیستون', 'فلات ایران'],
};

const CATEGORY_CLASSIFIER_TERMS: Record<string, string[]> = {
  'تاریخ و تمدن': ['پادشاه', 'سلسله', 'امپراتوری', 'تاریخ', 'قرن', 'سده', 'جنگ', 'نبرد', 'حکومت', 'دوره', 'تمدن', 'انقلاب', 'باستان'],
  'علوم و فناوری': ['اختراع', 'مهندسی', 'ابزار', 'دستگاه', 'فناوری', 'ماشین', 'صنعتی', 'مخترع', 'کشف'],
  'جغرافیا و ملل': ['پایتخت', 'کشور', 'استان', 'شهر', 'رود', 'رودخانه', 'کوه', 'اقیانوس', 'دریا', 'جزیره', 'قاره', 'مرز', 'تنگه', 'خلیج'],
  'ادبیات و هنر': ['شاعر', 'نویسنده', 'رمان', 'کتاب', 'شعر', 'دیوان', 'نقاش', 'نقاشی', 'مجسمه', 'هنر', 'ادبیات', 'تئاتر'],
  'نجوم و فضا': ['سیاره', 'ستاره', 'کهکشان', 'منظومه', 'خورشید', 'فضا', 'تلسکوپ', 'فضاپیما', 'سیاه‌چاله', 'قمر', 'شهاب', 'نجوم', 'مدار'],
  'طبیعت و زیست‌شناسی': ['گونه', 'جانور', 'پرنده', 'پستاندار', 'خزنده', 'ماهی', 'گیاه', 'درخت', 'جنگل', 'زیست', 'بوم', 'ژن', 'فتوسنتز', 'حشره'],
  'اقتصاد و جامعه': ['اقتصاد', 'بازار', 'بانک', 'پول', 'ارز', 'تجارت', 'تولید ناخالص', 'حقوق', 'قانون', 'سازمان ملل', 'جامعه', 'سرمایه', 'تورم'],
  'ورزش و فرهنگ عمومی': ['ورزش', 'فوتبال', 'المپیک', 'مسابقه', 'قهرمان', 'مدال', 'شطرنج', 'کشتی', 'تیم', 'باشگاه', 'جشن', 'آیین'],
  'فیزیک و شیمی': ['فیزیک', 'شیمی', 'عنصر', 'اتم', 'مولکول', 'الکترون', 'پروتون', 'نیرو', 'انرژی', 'دما', 'ترکیب شیمیایی', 'اسید', 'کوانتوم'],
  'پزشکی و سلامت': ['پزشکی', 'بیماری', 'درمان', 'ویتامین', 'دارو', 'واکسن', 'جراحی', 'خون', 'قلب', 'مغز', 'اندام', 'بهداشت', 'سلامت'],
  'ریاضیات و منطق': ['ریاضی', 'عدد', 'معادله', 'هندسه', 'مثلث', 'زاویه', 'قضیه', 'احتمال', 'جبر', 'انتگرال', 'لگاریتم', 'دنباله'],
  'فناوری اطلاعات و هوش مصنوعی': ['رایانه', 'کامپیوتر', 'نرم‌افزار', 'اینترنت', 'هوش مصنوعی', 'الگوریتم', 'برنامه‌نویسی', 'شبکه', 'پروتکل', 'وب', 'داده', 'تراشه'],
  'سینما و موسیقی': ['فیلم', 'سینما', 'کارگردان', 'بازیگر', 'موسیقی', 'آهنگساز', 'سمفونی', 'ساز', 'آواز', 'جشنواره فیلم', 'اسکار'],
  'معماری و آثار تاریخی': ['معماری', 'بنا', 'کاخ', 'مسجد', 'گنبد', 'ستون', 'قلعه', 'آرامگاه', 'پل تاریخی', 'میراث جهانی', 'معبد'],
  'فلسفه و اندیشه': ['فلسفه', 'فیلسوف', 'منطق', 'حکمت', 'اندیشه', 'اخلاق', 'مکتب فکری', 'معرفت', 'وجود', 'افلاطون', 'ارسطو', 'ابن‌سینا'],
  'ایران‌شناسی و تمدن ایرانی': ['ایران', 'ایرانی', 'هخامنشی', 'ساسانی', 'قنات', 'نوروز', 'شیراز', 'اصفهان', 'نیشابور', 'تخت جمشید', 'فردوسی', 'فارسی'],
};

function inferPersianCategory(title: string, extract: string, requestedCategory: string): string {
  if (requestedCategory !== 'ALL' && CATEGORIES.includes(requestedCategory as (typeof CATEGORIES)[number])) {
    return requestedCategory;
  }
  const text = `${title} ${extract}`.toLowerCase();
  let bestCat = 'علوم و فناوری';
  let bestScore = 0;

  for (const [cat, keywords] of Object.entries(CATEGORY_CLASSIFIER_TERMS)) {
    let score = 0;
    for (const kw of keywords) {
      if (text.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCat = cat;
    }
  }
  return bestScore > 0 ? bestCat : CATEGORIES[randomInt(0, CATEGORIES.length)];
}

const WIKI_HEADERS = {
  'User-Agent': 'DanaNama/1.0 (https://dananama.local; knowledge-app)',
};

interface MediaWikiBatchResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        ns?: number;
        title?: string;
        extract?: string;
        fullurl?: string;
      }
    >;
  };
}

function isUsefulEncyclopedicArticle(
  title: string,
  extract: string,
  hasExplicitTopic: boolean
): boolean {
  if (!title || !extract) return false;
  if (extract.trim().length < (hasExplicitTopic ? 80 : 120)) return false;
  if (/^\d+$/.test(title)) return false;
  if (title.includes('ابهام‌زدایی') || title.startsWith('فهرست ')) return false;
  if (!hasExplicitTopic) {
    if (
      extract.includes('روستایی است در') ||
      extract.includes('یک اندیس') ||
      extract.includes('دهستانی در')
    ) {
      return false;
    }
  }
  return true;
}

function extractBatchPages(
  data: MediaWikiBatchResponse | null,
  requestedCategory: string,
  hasExplicitTopic: boolean,
  seenTitles: Set<string>
): WikiSummary[] {
  const pages = Object.values(data?.query?.pages ?? {});
  const out: WikiSummary[] = [];

  for (const p of pages) {
    const title = p.title?.trim() ?? '';
    const extract = p.extract?.replace(/\s+/g, ' ').trim() ?? '';
    if (!isUsefulEncyclopedicArticle(title, extract, hasExplicitTopic)) continue;
    if (seenTitles.has(title)) continue;
    seenTitles.add(title);
    out.push({
      title,
      extract,
      url:
        sanitizeServerHttpUrl(p.fullurl) ||
        `https://fa.wikipedia.org/wiki/${encodeURIComponent(title)}`,
      inferredCategory: inferPersianCategory(title, extract, requestedCategory),
    });
  }
  return out;
}

async function fetchPersianWikipediaSummaries(
  topic: string | undefined,
  category: string,
  needed: number
): Promise<WikiSummary[]> {
  const summaries: WikiSummary[] = [];
  const seenTitles = new Set<string>();
  const hasExplicitTopic = Boolean(topic && topic.trim().length > 0);

  const searchQueries: string[] = [];
  if (hasExplicitTopic && topic) {
    searchQueries.push(topic.trim());
  } else if (category !== 'ALL' && CATEGORY_WIKI_KEYWORDS[category]) {
    const pool = [...CATEGORY_WIKI_KEYWORDS[category]].sort(() => Math.random() - 0.5);
    searchQueries.push(pool[0], pool[1] ?? pool[0]);
  } else {
    const allCats = Object.values(CATEGORY_WIKI_KEYWORDS).sort(() => Math.random() - 0.5);
    const k1 = allCats[0][Math.floor(Math.random() * allCats[0].length)];
    const k2 = allCats[1][Math.floor(Math.random() * allCats[1].length)];
    searchQueries.push(k1, k2);
  }

  // Batch MediaWiki search (returns up to 35 full extracts + URLs in a single HTTP request!)
  for (const qText of searchQueries) {
    if (summaries.length >= needed) break;
    const offset = hasExplicitTopic ? 0 : Math.floor(Math.random() * 45);
    const limit = Math.min(40, Math.max(20, needed + 10));
    const url =
      `https://fa.wikipedia.org/w/api.php?action=query&generator=search` +
      `&gsrsearch=${encodeURIComponent(qText)}&gsrnamespace=0&gsrlimit=${limit}&gsroffset=${offset}` +
      `&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exchars=550&format=json`;
    const data = await fetchJsonWithTimeout<MediaWikiBatchResponse>(url, WIKI_HEADERS, 8500);
    const items = extractBatchPages(data, category, hasExplicitTopic, seenTitles);
    summaries.push(...items);
  }

  // Top up any remaining slots using batch random generator (1 request = up to 40 articles)
  let round = 0;
  while (summaries.length < needed && round < 2) {
    round += 1;
    const limit = Math.min(45, Math.max(25, (needed - summaries.length) * 2));
    const randomUrl =
      `https://fa.wikipedia.org/w/api.php?action=query&generator=random` +
      `&grnnamespace=0&grnlimit=${limit}&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exchars=550&format=json`;
    const data = await fetchJsonWithTimeout<MediaWikiBatchResponse>(randomUrl, WIKI_HEADERS, 8500);
    const items = extractBatchPages(data, category, hasExplicitTopic, seenTitles);
    summaries.push(...items);
  }

  return summaries.slice(0, needed);
}

function maskArticleTitleInExtract(extract: string, title: string): string {
  const cleanTitle = title.replace(/\s*\(.*?\)\s*/g, '').trim();
  const sentences = extract
    .split(/[.!؟\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 22);
  let clue = sentences[0] || extract.slice(0, 200);
  if (clue.length < 45 && sentences[1]) {
    clue = `${clue}. ${sentences[1]}`;
  }
  if (!cleanTitle || cleanTitle.length < 2) return clue;
  const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  clue = clue.replace(new RegExp(escaped, 'gi'), '___');
  // Also mask multi-word title subparts if whole title didn't appear
  const words = cleanTitle.split(/\s+/).filter((w) => w.length >= 4);
  if (!clue.includes('___') && words.length >= 2) {
    for (const w of words) {
      const escW = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      clue = clue.replace(new RegExp(escW, 'g'), '___');
    }
  }
  return clue.slice(0, 240);
}

function pickSmartWikiDistractors(target: WikiSummary, pool: WikiSummary[]): string[] {
  const sameCategory = pool.filter(
    (a) => a.title !== target.title && a.inferredCategory === target.inferredCategory
  );
  const others = pool.filter(
    (a) => a.title !== target.title && a.inferredCategory !== target.inferredCategory
  );
  const targetLen = target.title.length;
  const scoreByLength = (a: WikiSummary) => Math.abs(a.title.length - targetLen) + Math.random() * 8;

  const ranked = [
    ...sameCategory.sort((a, b) => scoreByLength(a) - scoreByLength(b)),
    ...others.sort((a, b) => scoreByLength(a) - scoreByLength(b)),
  ];

  const picked: string[] = [];
  const seen = new Set<string>([target.title]);
  for (const item of ranked) {
    if (!seen.has(item.title)) {
      seen.add(item.title);
      picked.push(item.title);
      if (picked.length === 3) break;
    }
  }
  return picked;
}

function buildDirectWikipediaQuestions(
  articles: WikiSummary[],
  params: {category: string; difficulty: string; count: number}
): CuratedQuestionOut[] {
  const questions: CuratedQuestionOut[] = [];
  const limit = Math.min(params.count, articles.length);

  for (let i = 0; i < limit; i += 1) {
    const target = articles[i];
    const distractors = pickSmartWikiDistractors(target, articles);
    if (distractors.length < 3) continue;

    const clue = maskArticleTitleInExtract(target.extract, target.title);
    const shuffled = shuffleOptions(
      [target.title, distractors[0], distractors[1], distractors[2]],
      0
    );

    const cat =
      params.category !== 'ALL' && CATEGORIES.includes(params.category as (typeof CATEGORIES)[number])
        ? params.category
        : target.inferredCategory;

    const templateIdx = i % 4;
    let questionText: string;
    if (templateIdx === 0) {
      questionText = `در حوزه «${cat}»، توصیف زیر اشاره به کدام گزینه دارد؟\n«${clue}»`;
    } else if (templateIdx === 1) {
      questionText = `عبارت دانشنامه‌ای زیر تعریف کدام یک از موارد زیر است؟\n«${clue}»`;
    } else if (templateIdx === 2) {
      questionText = `کدام عنوان با این شرح در دانشنامه ویکی‌پدیا مطابقت دارد؟\n«${clue}»`;
    } else {
      questionText = `بر اساس داده‌های دانشنامه‌ای، جای خالی (___) به کدام مورد اشاره می‌کند؟\n«${clue}»`;
    }

    questions.push({
      category: cat,
      questionText,
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation: target.extract.slice(0, 340),
      sourceName: `ویکی‌پدیا فارسی — ${target.title}`,
      sourceUrl: target.url,
      curatedBy: 'ویکی‌پدیا فارسی (مستقیم بدون مصرف سهمیه AI)',
      difficulty:
        params.difficulty !== 'ALL'
          ? normalizeServerSideDifficulty(params.difficulty)
          : DIFFICULTIES[
              Math.min(
                9,
                Math.max(0, Math.floor((target.extract.length - 100) / 48) + (i % 2))
              )
            ],
    });
  }

  return questions;
}

async function curateFromWikipediaFa(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  allowAiEnrichment: boolean;
}) {
  const poolSize = Math.min(36, Math.max(params.count + 6, 10));
  const articles = await fetchPersianWikipediaSummaries(params.topic, params.category, poolSize);
  if (articles.length < 4) {
    throw new Error('دریافت مقالات از ویکی‌پدیا فارسی با مشکل مواجه شد.');
  }

  const wikiSources = articles.slice(0, 10).map((a) => ({
    title: `ویکی‌پدیا فارسی: ${a.title}`,
    uri: a.url,
  }));

  if (params.allowAiEnrichment && process.env.GEMINI_API_KEY) {
    try {
      const chunkSize = 10;
      const relevantArticles = articles.slice(0, Math.min(articles.length, params.count + 2));
      const articleChunks: WikiSummary[][] = [];
      for (let i = 0; i < relevantArticles.length; i += chunkSize) {
        articleChunks.push(relevantArticles.slice(i, i + chunkSize));
      }

      const settled = await Promise.allSettled(
        articleChunks.slice(0, 3).map((chunk, chunkIdx) => {
          const chunkNeeded =
            chunkIdx === articleChunks.slice(0, 3).length - 1
              ? Math.max(1, params.count - chunkIdx * chunkSize)
              : Math.min(chunk.length, chunkSize);
          const notes = chunk
            .map((a, idx) => `${idx + 1}. عنوان: ${a.title}\nمتن: ${a.extract}\nلینک: ${a.url}`)
            .join('\n\n');
          return curateWithGeminiFlashLiteSingle({
            category: params.category,
            difficulty: params.difficulty,
            topic: params.topic,
            count: chunkNeeded,
            excludeHints: params.excludeHints,
            contextNotes: notes,
            contextSources: chunk.slice(0, 4).map((a) => ({
              title: `ویکی‌پدیا فارسی: ${a.title}`,
              uri: a.url,
            })),
            modelLabel: 'ویکی‌پدیا فارسی + Gemini 3.5 Flash Lite',
          });
        })
      );

      const aiQuestions: CuratedQuestionOut[] = [];
      for (const res of settled) {
        if (res.status === 'fulfilled') {
          aiQuestions.push(...res.value.questions);
        }
      }

      if (aiQuestions.length >= Math.min(params.count, 3)) {
        if (aiQuestions.length < params.count) {
          const directTopUp = buildDirectWikipediaQuestions(
            articles.slice(aiQuestions.length),
            {...params, count: params.count - aiQuestions.length}
          );
          aiQuestions.push(...directTopUp);
        }
        return {
          questions: aiQuestions.slice(0, params.count),
          groundingSources: wikiSources,
          usedMethod: 'wikipedia-fa',
        };
      }
    } catch {
      // Fall through to direct Wikipedia extraction
    }
  }

  const directQuestions = buildDirectWikipediaQuestions(articles, params);
  return {questions: directQuestions, groundingSources: wikiSources, usedMethod: 'wikipedia-fa'};
}

// Method 4: Global Trivia APIs (The Trivia API + Open Trivia DB) with category filtering & chunked AI translation
function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&rsquo;/g, '’')
    .replace(/&ldquo;/g, '«')
    .replace(/&rdquo;/g, '»');
}

function mapTriviaDifficulty(diff: string): string {
  const d = diff.toLowerCase();
  if (d === 'easy') return randomInt(0, 2) === 0 ? 'سطح ۲' : 'سطح ۳';
  if (d === 'hard') return randomInt(0, 2) === 0 ? 'سطح ۸' : 'سطح ۹';
  return randomInt(0, 2) === 0 ? 'سطح ۵' : 'سطح ۶';
}

function mapTriviaCategory(cat: string): string {
  const c = cat.toLowerCase();
  if (c.includes('history')) return 'تاریخ و تمدن';
  if (c.includes('computer') || c.includes('video game')) return 'فناوری اطلاعات و هوش مصنوعی';
  if (c.includes('math')) return 'ریاضیات و منطق';
  if (c.includes('music') || c.includes('film') || c.includes('tv')) return 'سینما و موسیقی';
  if (c.includes('science') || c.includes('tech')) return 'فیزیک و شیمی';
  if (c.includes('geography')) return 'جغرافیا و ملل';
  if (c.includes('art') || c.includes('literature') || c.includes('book')) return 'ادبیات و هنر';
  if (c.includes('sport')) return 'ورزش و فرهنگ عمومی';
  if (c.includes('nature') || c.includes('animal')) return 'طبیعت و زیست‌شناسی';
  if (c.includes('society')) return 'اقتصاد و جامعه';
  return 'ورزش و فرهنگ عمومی';
}

function getTriviaApiCategoryParam(category: string): string {
  switch (category) {
    case 'تاریخ و تمدن':
    case 'ایران‌شناسی و تمدن ایرانی':
    case 'معماری و آثار تاریخی':
      return '&categories=history';
    case 'علوم و فناوری':
    case 'فیزیک و شیمی':
    case 'پزشکی و سلامت':
    case 'ریاضیات و منطق':
    case 'فناوری اطلاعات و هوش مصنوعی':
    case 'طبیعت و زیست‌شناسی':
    case 'نجوم و فضا':
      return '&categories=science';
    case 'جغرافیا و ملل':
      return '&categories=geography';
    case 'ادبیات و هنر':
    case 'فلسفه و اندیشه':
      return '&categories=arts_and_literature';
    case 'سینما و موسیقی':
      return '&categories=music,film_and_tv';
    case 'ورزش و فرهنگ عمومی':
      return '&categories=sport_and_leisure,general_knowledge';
    case 'اقتصاد و جامعه':
      return '&categories=society_and_culture';
    default:
      return '';
  }
}

function getOpenTdbCategoryParam(category: string): string {
  switch (category) {
    case 'تاریخ و تمدن':
    case 'معماری و آثار تاریخی':
    case 'ایران‌شناسی و تمدن ایرانی':
      return '&category=23';
    case 'فناوری اطلاعات و هوش مصنوعی':
    case 'علوم و فناوری':
      return '&category=18';
    case 'ریاضیات و منطق':
      return '&category=19';
    case 'فیزیک و شیمی':
    case 'پزشکی و سلامت':
    case 'طبیعت و زیست‌شناسی':
    case 'نجوم و فضا':
      return '&category=17';
    case 'جغرافیا و ملل':
      return '&category=22';
    case 'ادبیات و هنر':
    case 'فلسفه و اندیشه':
      return '&category=10';
    case 'سینما و موسیقی':
      return '&category=11';
    case 'ورزش و فرهنگ عمومی':
      return '&category=21';
    default:
      return '';
  }
}

async function curateFromGlobalTrivia(params: {
  category: string;
  difficulty: string;
  count: number;
  excludeHints?: string[];
  preferPersianOnly?: boolean;
}) {
  const fetchAmount = Math.min(30, Math.max(params.count, 10));
  const diffTier = params.difficulty !== 'ALL' ? getDifficultyTierNumber(params.difficulty) : null;
  const diffQuery =
    diffTier === null
      ? ''
      : diffTier <= 3
        ? '&difficulties=easy'
        : diffTier <= 7
          ? '&difficulties=medium'
          : '&difficulties=hard';
  const triviaCatQuery = getTriviaApiCategoryParam(params.category);

  const rawItems: Array<{
    question: string;
    correct: string;
    incorrect: string[];
    category: string;
    difficulty: string;
    sourceName: string;
    sourceUrl: string;
  }> = [];

  const triviaData = await fetchJsonWithTimeout<
    Array<{
      question?: {text?: string};
      correctAnswer?: string;
      incorrectAnswers?: string[];
      category?: string;
      difficulty?: string;
    }>
  >(`https://the-trivia-api.com/v2/questions?limit=${fetchAmount}${diffQuery}${triviaCatQuery}`);

  if (Array.isArray(triviaData)) {
    for (const item of triviaData) {
      if (
        item.question?.text &&
        item.correctAnswer &&
        Array.isArray(item.incorrectAnswers) &&
        item.incorrectAnswers.length === 3
      ) {
        rawItems.push({
          question: item.question.text,
          correct: item.correctAnswer,
          incorrect: item.incorrectAnswers,
          category: mapTriviaCategory(item.category || ''),
          difficulty: mapTriviaDifficulty(item.difficulty || 'medium'),
          sourceName: 'The Trivia API',
          sourceUrl: 'https://the-trivia-api.com/',
        });
      }
    }
  }

  if (rawItems.length < params.count) {
    const otdbDiff =
      diffTier === null
        ? ''
        : diffTier <= 3
          ? '&difficulty=easy'
          : diffTier <= 7
            ? '&difficulty=medium'
            : '&difficulty=hard';
    const otdbCat = getOpenTdbCategoryParam(params.category);
    const otdbJson = await fetchJsonWithTimeout<{
      results?: Array<{
        question: string;
        correct_answer: string;
        incorrect_answers: string[];
        category: string;
        difficulty: string;
      }>;
    }>(
      `https://opentdb.com/api.php?amount=${Math.min(25, fetchAmount)}${otdbCat}&type=multiple${otdbDiff}`
    );

    for (const r of otdbJson?.results ?? []) {
      if (r.incorrect_answers?.length === 3) {
        rawItems.push({
          question: decodeHtmlEntities(r.question),
          correct: decodeHtmlEntities(r.correct_answer),
          incorrect: r.incorrect_answers.map(decodeHtmlEntities),
          category: mapTriviaCategory(r.category),
          difficulty: mapTriviaDifficulty(r.difficulty),
          sourceName: 'Open Trivia Database',
          sourceUrl: 'https://opentdb.com/',
        });
      }
    }
  }

  if (rawItems.length === 0) {
    throw new Error('امکان دریافت سوال از بانک‌های جهانی Trivia در این لحظه وجود نداشت.');
  }

  const slicedItems = rawItems.slice(0, params.count);

  // Translate in parallel chunks of up to 10 via Gemini 3.5 Flash Lite
  if (process.env.GEMINI_API_KEY) {
    const chunks: Array<typeof slicedItems> = [];
    for (let i = 0; i < slicedItems.length; i += 10) {
      chunks.push(slicedItems.slice(i, i + 10));
    }

    const settled = await Promise.allSettled(
      chunks.map((chunk) => {
        const notes = chunk
          .map(
            (item, i) =>
              `${i + 1}. دسته پیشنهادی: ${item.category} | سختی: ${item.difficulty} | سوال انگلیسی: ${item.question} | پاسخ صحیح: ${item.correct} | گزینه‌های غلط: ${item.incorrect.join(' / ')} | منبع: ${item.sourceName} (${item.sourceUrl})`
          )
          .join('\n');

        return curateWithGeminiFlashLiteSingle({
          category: params.category,
          difficulty: params.difficulty,
          count: chunk.length,
          excludeHints: params.excludeHints,
          contextNotes: `این سوالات معتبر انگلیسی را به فارسی کاملاً روان و معیار ترجمه کن و برای هرکدام توضیح کوتاه فارسی بنویس:\n${notes}`,
          contextSources: [{title: chunk[0].sourceName, uri: chunk[0].sourceUrl}],
          modelLabel: `${chunk[0].sourceName} + ترجمه Gemini 3.5 Flash Lite`,
        });
      })
    );

    const translatedQuestions: CuratedQuestionOut[] = [];
    for (const res of settled) {
      if (res.status === 'fulfilled') {
        translatedQuestions.push(...res.value.questions);
      }
    }

    if (translatedQuestions.length > 0) {
      return {
        questions: translatedQuestions,
        groundingSources: [{title: slicedItems[0].sourceName, uri: slicedItems[0].sourceUrl}],
        usedMethod: 'global-trivia',
      };
    }
  }

  if (params.preferPersianOnly) {
    throw new Error('ترجمه فارسی سوالات Trivia به دلیل محدودیت موقت سهمیه انجام نشد.');
  }

  const questions: CuratedQuestionOut[] = slicedItems.map((item) => {
    const shuffled = shuffleOptions(
      [item.correct, item.incorrect[0], item.incorrect[1], item.incorrect[2]],
      0
    );
    return {
      category:
        params.category !== 'ALL' && CATEGORIES.includes(params.category as (typeof CATEGORIES)[number])
          ? params.category
          : item.category,
      questionText: item.question,
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation: `پاسخ صحیح: ${item.correct} (دریافت مستقیم از ${item.sourceName})`,
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl,
      curatedBy: `${item.sourceName} (متن اصلی)`,
      difficulty:
        params.difficulty !== 'ALL'
          ? normalizeServerSideDifficulty(params.difficulty)
          : item.difficulty,
    };
  });

  return {
    questions,
    groundingSources: [{title: slicedItems[0].sourceName, uri: slicedItems[0].sourceUrl}],
    usedMethod: 'global-trivia',
  };
}

// Method 5: Turbo Bulk Multi-Source Pipeline — fires concurrent pipelines + server-side deduplication + zero-quota fallback top-up
async function curateTurboBulk(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  excludeHashSet: Set<string>;
}) {
  const target = params.count;
  const hasKey = Boolean(process.env.GEMINI_API_KEY);

  const flashCount = hasKey ? Math.max(4, Math.ceil(target * 0.45)) : 0;
  const searchCount = hasKey ? Math.max(3, Math.ceil(target * 0.35)) : 0;
  const wikiCount = Math.max(6, Math.ceil(target * 0.65));

  const tasks: Array<{
    name: string;
    promise: Promise<{
      questions: CuratedQuestionOut[];
      groundingSources: Array<{title: string; uri: string}>;
      usedMethod: string;
    }>;
  }> = [];

  if (hasKey && flashCount > 0) {
    tasks.push({
      name: 'gemini-flash-lite',
      promise: curateWithGeminiFlashLite({
        category: params.category,
        difficulty: params.difficulty,
        topic: params.topic,
        count: Math.min(12, flashCount),
        excludeHints: params.excludeHints,
      }),
    });
  }

  if (hasKey && searchCount > 0) {
    tasks.push({
      name: 'gemini-hydrogen-search',
      promise: curateWithGeminiHydrogenSearch({
        category: params.category,
        difficulty: params.difficulty,
        topic: params.topic,
        count: Math.min(10, searchCount),
        excludeHints: params.excludeHints,
      }),
    });
  }

  tasks.push({
    name: 'wikipedia-fa',
    promise: curateFromWikipediaFa({
      category: params.category,
      difficulty: params.difficulty,
      topic: params.topic,
      count: wikiCount,
      excludeHints: params.excludeHints,
      allowAiEnrichment: false,
    }),
  });

  const settled = await Promise.allSettled(tasks.map((t) => t.promise));

  const collected: CuratedQuestionOut[] = [];
  const allSources: Array<{title: string; uri: string}> = [];
  const usedMethods: string[] = [];
  let quotaHit = false;

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      usedMethods.push(tasks[idx].name);
      collected.push(...res.value.questions);
      allSources.push(...res.value.groundingSources);
    } else if (isQuotaExhaustedError(res.reason)) {
      quotaHit = true;
    }
  });

  // Top up from zero-quota Wikipedia if deduplication or AI quota reduced count
  let deduped = deduplicateQuestions(collected, params.excludeHashSet, target, params.excludeHints);
  if (deduped.items.length < target) {
    try {
      const topUpNeeded = Math.min(24, target - deduped.items.length + 4);
      const topUp = await curateFromWikipediaFa({
        category: params.category,
        difficulty: params.difficulty,
        topic: params.topic,
        count: topUpNeeded,
        allowAiEnrichment: false,
      });
      if (!usedMethods.includes('wikipedia-fa')) {
        usedMethods.push('wikipedia-fa');
      }
      collected.push(...topUp.questions);
      allSources.push(...topUp.groundingSources);
      deduped = deduplicateQuestions(collected, params.excludeHashSet, target, params.excludeHints);
    } catch {
      // keep what we already gathered
    }
  }

  if (deduped.items.length === 0) {
    throw new Error('دریافت سوال جدید غیرتکراری در این نوبت ممکن نشد.');
  }

  const uniqueSources = Array.from(
    new Map(allSources.map((s) => [s.uri, s])).values()
  ).slice(0, 12);

  return {
    questions: deduped.items,
    groundingSources: uniqueSources,
    usedMethod: 'turbo-bulk',
    usedMethods,
    quotaHit,
    duplicatesFilteredOnServer: deduped.filteredCount,
  };
}

async function runMultiMethodCuration(params: {
  method: string;
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  excludeHashes?: string[];
  preferDirectWiki?: boolean;
  preferPersianOnly?: boolean;
}) {
  const excludeHashSet = new Set<string>(
    (params.excludeHashes ?? []).map((h) => normalizeQuestionHashServer(h)).filter(Boolean)
  );
  for (const hint of params.excludeHints ?? []) {
    const h = normalizeQuestionHashServer(hint);
    if (h) excludeHashSet.add(h);
  }

  if (params.method === 'turbo-bulk') {
    return curateTurboBulk({...params, excludeHashSet});
  }

  let rawResult: {
    questions: CuratedQuestionOut[];
    groundingSources: Array<{title: string; uri: string}>;
    usedMethod: string;
    usedMethods?: string[];
    quotaHit?: boolean;
    duplicatesFilteredOnServer?: number;
  };

  if (params.method === 'gemini-hydrogen-search') {
    rawResult = await curateWithGeminiHydrogenSearch(params);
  } else if (params.method === 'gemini-flash-lite') {
    rawResult = await curateWithGeminiFlashLite(params);
  } else if (params.method === 'wikipedia-fa') {
    rawResult = await curateFromWikipediaFa({
      ...params,
      allowAiEnrichment: !params.preferDirectWiki,
    });
  } else if (params.method === 'global-trivia') {
    rawResult = await curateFromGlobalTrivia({
      ...params,
      preferPersianOnly: params.preferPersianOnly ?? false,
    });
  } else {
    // 'auto-smart': rotate & fallback across free AI models and Persian Wikipedia
    const attempts: Array<() => Promise<{
      questions: CuratedQuestionOut[];
      groundingSources: Array<{title: string; uri: string}>;
      usedMethod: string;
    }>> = [
      () => curateWithGeminiFlashLite(params),
      () => curateWithGeminiHydrogenSearch(params),
      () => curateFromWikipediaFa({...params, allowAiEnrichment: false}),
    ];

    let lastError: unknown;
    let succeeded:
      | {
          questions: CuratedQuestionOut[];
          groundingSources: Array<{title: string; uri: string}>;
          usedMethod: string;
        }
      | undefined;
    let quotaHit = false;

    for (const run of attempts) {
      try {
        succeeded = await run();
        break;
      } catch (err) {
        if (isQuotaExhaustedError(err)) quotaHit = true;
        lastError = err;
      }
    }
    if (!succeeded) {
      throw lastError ?? new Error('گردآوری سوالات با روش‌های موجود ناموفق بود.');
    }
    rawResult = {...succeeded, quotaHit, usedMethods: [succeeded.usedMethod]};
  }

  const deduped = deduplicateQuestions(
    rawResult.questions,
    excludeHashSet,
    params.count,
    params.excludeHints
  );
  return {
    ...rawResult,
    questions: deduped.items,
    duplicatesFilteredOnServer: deduped.filteredCount,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '8mb'}));

  const createRateLimiter = (options: {
    windowMs: number;
    max: number;
    message: string;
  }) => {
    const hits = new Map<string, {count: number; resetAt: number}>();
    const maxTrackedKeys = 5000;
    const cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }, Math.max(options.windowMs, 60_000));
    cleanupTimer.unref?.();

    return (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.method === 'OPTIONS') {
        next();
        return;
      }
      const key = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 128);
      const now = Date.now();
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        if (hits.size >= maxTrackedKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey) hits.delete(oldestKey);
        }
        entry = {count: 0, resetAt: now + options.windowMs};
        hits.set(key, entry);
      }
      entry.count += 1;
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - entry.count)));
      if (entry.count > options.max) {
        const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({error: options.message});
        return;
      }
      next();
    };
  };

  const allowedSyncOrigins = new Set(
    (process.env.SYNC_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean)
  );

  const isAllowedSyncOrigin = (originHeader: string, req: express.Request): boolean => {
    const normalized = originHeader.trim().replace(/\/+$/, '').toLowerCase();
    if (!normalized) return false;
    if (allowedSyncOrigins.has(normalized)) return true;
    try {
      const parsed = new URL(normalized);
      const forwardedHost = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const host = (forwardedHost || String(req.headers.host || '')).toLowerCase();
      return Boolean(host && parsed.host.toLowerCase() === host);
    } catch {
      return false;
    }
  };

  const configuredSyncToken = (process.env.SYNC_API_TOKEN || '').trim();
  const verifySyncToken = (req: express.Request): boolean => {
    if (!configuredSyncToken) return true;
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) return false;
    const provided = authHeader.slice(7).trim();
    const expectedBuf = Buffer.from(configuredSyncToken, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return timingSafeEqual(expectedBuf, providedBuf);
  };

  const syncRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    message: 'تعداد درخواست‌های همگام‌سازی بیش از حد مجاز است؛ چند لحظه بعد دوباره تلاش کنید.',
  });
  const curateRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 20,
    message: 'تعداد درخواست‌های گردآوری سوال بیش از حد مجاز است؛ یک دقیقه صبر کنید.',
  });
  const analyzeRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    message: 'تعداد درخواست‌های بررسی و تحلیل سوال بیش از حد مجاز است؛ چند لحظه صبر کنید.',
  });

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, timestamp: new Date().toISOString()});
  });

  // Network Synchronization API (supports LAN / multi-PC Windows clients)
  app.use('/api/sync', (req, res, next) => {
    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      if (isAllowedSyncOrigin(originHeader, req)) {
        res.setHeader('Access-Control-Allow-Origin', originHeader.trim());
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept,Authorization');
      } else if (req.method === 'OPTIONS') {
        res.status(403).end();
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use('/api/sync', syncRateLimiter);
  app.use('/api/sync', (req, res, next) => {
    if (!verifySyncToken(req)) {
      res.status(401).json({
        error: 'برای دسترسی به سرور همگام‌سازی شبکه، توکن امنیتی معتبر مورد نیاز است.',
      });
      return;
    }
    next();
  });

  app.get('/api/sync/info', async (_req, res) => {
    try {
      const info = await getServerSyncInfo();
      res.json(info);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در خواندن وضعیت سرور شبکه',
      });
    }
  });

  app.post('/api/sync/exchange', async (req, res) => {
    try {
      const body = req.body ?? {};
      const deviceId =
        typeof body.deviceId === 'string' && body.deviceId.trim()
          ? body.deviceId.trim().slice(0, 80)
          : 'anonymous-node';
      const since =
        typeof body.since === 'string' && body.since.trim() ? body.since.trim() : null;
      const changes = Array.isArray(body.changes) ? body.changes : [];

      if (changes.length > 5000) {
        res.status(400).json({error: 'تعداد رکوردهای ارسالی در یک نوبت همگام‌سازی بیش از حد مجاز است.'});
        return;
      }

      const result = await exchangeServerSync({deviceId, since, changes});
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در تبادل همگام‌سازی شبکه',
      });
    }
  });

  app.get('/api/sync/export', async (_req, res) => {
    try {
      const snapshot = await exportServerSnapshot();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در دریافت نسخه پشتیبان سرور',
      });
    }
  });

  app.get('/api/sync/backups', async (_req, res) => {
    try {
      const backups = await listServerBackups();
      res.json({backups});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در دریافت فهرست پشتیبان‌های سرور',
      });
    }
  });

  app.post('/api/sync/backups', async (req, res) => {
    try {
      const body = req.body ?? {};
      const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) : undefined;
      const reason = body.reason === 'auto-pre-restore' ? 'auto-pre-restore' : 'manual';
      const backup = await createServerBackup(label, reason);
      res.status(201).json({backup});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ایجاد نسخه پشتیبان روی سرور',
      });
    }
  });

  app.get('/api/sync/backups/:id/download', async (req, res) => {
    try {
      const id = String(req.params.id ?? '');
      const {filename, content} = await readServerBackupFile(id);
      res.setHeader('Content-Type', 'application/json;charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'نسخه پشتیبان یافت نشد.';
      const status = msg.includes('معتبر نیست') || msg.includes('مجاز') ? 400 : 404;
      res.status(status).json({error: msg});
    }
  });

  app.post('/api/sync/backups/:id/restore', async (req, res) => {
    try {
      const id = String(req.params.id ?? '');
      const result = await restoreServerBackup(id);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در بازیابی نسخه پشتیبان سرور';
      const status = msg.includes('معتبر نیست') || msg.includes('مجاز') ? 400 : 500;
      res.status(status).json({error: msg});
    }
  });

  app.delete('/api/sync/backups/:id', async (req, res) => {
    try {
      const id = String(req.params.id ?? '');
      await deleteServerBackup(id);
      res.json({ok: true, id});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در حذف نسخه پشتیبان سرور';
      const status = msg.includes('معتبر نیست') || msg.includes('مجاز') ? 400 : 404;
      res.status(status).json({error: msg});
    }
  });

  app.post('/api/questions/curate', curateRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const method = typeof body.method === 'string' ? body.method : 'auto-smart';
      const category = typeof body.category === 'string' ? body.category : 'ALL';
      const difficulty = typeof body.difficulty === 'string' ? body.difficulty : 'ALL';
      const topic = typeof body.topic === 'string' ? body.topic.slice(0, 120) : undefined;
      const requestedCount = Number(body.count ?? 5);
      const count = Number.isFinite(requestedCount)
        ? Math.min(24, Math.max(1, Math.trunc(requestedCount)))
        : 5;
      const excludeHints = Array.isArray(body.excludeHints)
        ? body.excludeHints.filter((x: unknown): x is string => typeof x === 'string').slice(0, 80)
        : [];
      const excludeHashes = Array.isArray(body.excludeHashes)
        ? body.excludeHashes.filter((x: unknown): x is string => typeof x === 'string').slice(0, 2500)
        : [];
      const preferDirectWiki = Boolean(body.preferDirectWiki);
      const preferPersianOnly = Boolean(body.preferPersianOnly);

      const result = await runMultiMethodCuration({
        method,
        category,
        difficulty,
        topic,
        count,
        excludeHints,
        excludeHashes,
        preferDirectWiki,
        preferPersianOnly,
      });

      res.json(result);
    } catch (error) {
      if (isQuotaExhaustedError(error)) {
        res.status(429).json({
          error:
            'سهمیه مدل هوش مصنوعی انتخاب‌شده موقتاً پر شده است. می‌توانید روش «ویکی‌پدیا فارسی زنده» یا «توربو ترکیبی» را انتخاب کنید تا بدون توقف سوال دریافت نمایید.',
        });
        return;
      }
      const message =
        error instanceof Error ? error.message : 'خطای غیرمنتظره در گردآوری سوالات رخ داد.';
      console.error('Curate error:', message);
      res.status(500).json({error: message});
    }
  });

  app.post('/api/questions/analyze', analyzeRateLimiter, async (req, res) => {
    try {
      const body = req.body ?? {};
      const mode = body.mode === 'fact-check' ? 'fact-check' : 'explain';
      const questionText =
        typeof body.questionText === 'string' ? body.questionText.trim().slice(0, 2000) : '';
      const options = Array.isArray(body.options)
        ? body.options.map((o: unknown) => String(o).trim().slice(0, 400))
        : [];
      const correctIndex =
        typeof body.correctIndex === 'number' &&
        Number.isInteger(body.correctIndex) &&
        body.correctIndex >= 0 &&
        body.correctIndex <= 3
          ? body.correctIndex
          : 0;
      const explanation =
        typeof body.explanation === 'string' ? body.explanation.trim().slice(0, 2000) : '';

      if (questionText.length < 5 || options.length !== 4) {
        res.status(400).json({error: 'متن سوال و چهار گزینه برای بررسی الزامی است.'});
        return;
      }

      const ai = getAiClient();

      if (mode === 'fact-check') {
        const prompt = `سوال زیر و پاسخ علامت‌گذاری‌شده را با جستجوی وب راستی‌آزمایی کن:
سوال: ${questionText}
گزینه‌ها:
0: ${options[0]}
1: ${options[1]}
2: ${options[2]}
3: ${options[3]}
گزینه فعلی علامت‌گذاری‌شده به‌عنوان صحیح: اندیس ${correctIndex} («${options[correctIndex]}»)

فقط یک JSON معتبر با این ساختار برگردان:
{
  "isCurrentCorrect": true,
  "suggestedCorrectIndex": 0,
  "verdictSummary": "نتیجه راستی‌آزمایی در ۲ جمله دقیق به فارسی",
  "suggestedExplanation": "توضیح دانشنامه‌ای اصلاح‌شده و مستند به فارسی",
  "sourceName": "نام منبع معتبر",
  "sourceUrl": "آدرس اینترنتی منبع"
}`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'تو ویراستار علمی دانشنامه هستی. حقیقت را فقط با استناد به جستجوی وب بررسی کن و JSON معتبر برگردان.',
            tools: [{googleSearch: {}}],
            thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
          },
        });

        const parsed = extractJsonObject(response.text?.trim() || '{}');
        const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const groundingSources = rawChunks
          .map((c) => ({title: c.web?.title?.trim() || '', uri: c.web?.uri?.trim() || ''}))
          .filter((s) => s.uri.startsWith('http'));

        const rawSuggested = Number(parsed.suggestedCorrectIndex);
        const suggestedCorrectIndex =
          Number.isInteger(rawSuggested) && rawSuggested >= 0 && rawSuggested <= 3
            ? rawSuggested
            : correctIndex;

        res.json({
          mode: 'fact-check',
          isCurrentCorrect:
            typeof parsed.isCurrentCorrect === 'boolean'
              ? parsed.isCurrentCorrect
              : suggestedCorrectIndex === correctIndex,
          suggestedCorrectIndex,
          verdictSummary:
            typeof parsed.verdictSummary === 'string' && parsed.verdictSummary.trim()
              ? parsed.verdictSummary.trim()
              : 'بررسی با جستجوی وب انجام شد.',
          suggestedExplanation:
            typeof parsed.suggestedExplanation === 'string' && parsed.suggestedExplanation.trim()
              ? parsed.suggestedExplanation.trim()
              : explanation,
          sourceName:
            typeof parsed.sourceName === 'string' && parsed.sourceName.trim()
              ? parsed.sourceName.trim()
              : groundingSources[0]?.title || 'نتایج جستجوی وب',
          sourceUrl:
            typeof parsed.sourceUrl === 'string' && parsed.sourceUrl.startsWith('http')
              ? parsed.sourceUrl.trim()
              : groundingSources[0]?.uri || undefined,
          groundingSources: groundingSources.slice(0, 5),
        });
        return;
      }

      // mode === 'explain' — fast scholarly deep-dive using gemini-3.5-flash-lite
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: `برای پرسش زیر یک یادداشت دانشنامه‌ای عمیق‌تر و نکته‌ای برای به خاطر سپردن به فارسی معیار بنویس:
سوال: ${questionText}
پاسخ صحیح: ${options[correctIndex]}
توضیح فعلی: ${explanation || 'ندارد'}`,
        config: {
          systemInstruction:
            'تو مولف دانشنامه فارسی هستی. دقیق، مستند، خلاصه (حداکثر ۴ جمله) و آموزشی پاسخ بده.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              deepNote: {type: Type.STRING},
              memoryTip: {type: Type.STRING},
            },
            required: ['deepNote', 'memoryTip'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        deepNote?: string;
        memoryTip?: string;
      };
      res.json({
        mode: 'explain',
        deepNote: parsed.deepNote || explanation,
        memoryTip: parsed.memoryTip || '',
      });
    } catch (error) {
      if (isQuotaExhaustedError(error)) {
        res.status(429).json({
          error:
            'سهمیه موقت مدل هوش مصنوعی برای بررسی یا توضیح تکمیلی تکمیل شده است؛ چند لحظه بعد دوباره امتحان کنید.',
        });
        return;
      }
      const message =
        error instanceof Error ? error.message : 'خطا در تحلیل یا راستی‌آزمایی سوال.';
      res.status(500).json({error: message});
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: false,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });

    // HMR is disabled in this environment; serve a minimal no-WS client shim so
    // CSS injection and module hot-context calls work without WebSocket errors.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
export class ErrorOverlay extends HTMLElement {}
export function createHotContext(ownerPath) {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const search = url.slice(pathname.length, hashIdx >= 0 ? hashIdx : url.length);
  return pathname + (search ? search + '&' : '?') + queryToInject + hash;
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let el = null;
  const nodes = document.head.querySelectorAll('style[data-vite-dev-id]');
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].getAttribute('data-vite-dev-id') === id) {
      el = nodes[i];
      break;
    }
  }
  if (!el) {
    el = document.createElement('style');
    el.setAttribute('type', 'text/css');
    el.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(el);
  }
  el.textContent = content;
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  const nodes = document.head.querySelectorAll('style[data-vite-dev-id]');
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].getAttribute('data-vite-dev-id') === id) {
      nodes[i].remove();
    }
  }
}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distPath, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`DanaNama server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
