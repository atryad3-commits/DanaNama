import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import {
  exchangeServerSync,
  exportServerSnapshot,
  getServerSyncInfo,
} from './serverSyncStore';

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
] as const;

const DIFFICULTIES = ['آسان', 'متوسط', 'دشوار'] as const;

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
    const j = Math.floor(Math.random() * (i + 1));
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

    const diff = DIFFICULTIES.includes(q.difficulty as (typeof DIFFICULTIES)[number])
      ? String(q.difficulty)
      : requestedDifficulty !== 'ALL' && DIFFICULTIES.includes(requestedDifficulty as (typeof DIFFICULTIES)[number])
        ? requestedDifficulty
        : 'متوسط';

    const srcUrl =
      typeof q.sourceUrl === 'string' && q.sourceUrl.startsWith('http')
        ? q.sourceUrl.trim()
        : fallbackSources[0]?.uri || undefined;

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

// Method 1: Free model gemini-4-hydrogen + Google Search Grounding
async function curateWithGeminiHydrogenSearch(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
}) {
  const ai = getAiClient();
  const targetCategory =
    params.category === 'ALL'
      ? 'موضوعات متنوع اطلاعات عمومی (تاریخ، علوم، جغرافیا، ادبیات، نجوم، طبیعت، اقتصاد و ورزش)'
      : params.category;

  const diffClause =
    params.difficulty !== 'ALL'
      ? `تمامی سوالات باید در سطح سختی «${params.difficulty}» طراحی شوند.`
      : 'سوالات را در سطوح متنوع آسان، متوسط و دشوار طراحی کن.';

  const topicClause = params.topic?.trim()
    ? `با تمرکز بر محور: «${params.topic.trim()}»`
    : 'از حوزه‌های جذاب و مستند دانش عمومی';

  const excludeSection =
    params.excludeHints && params.excludeHints.length > 0
      ? `\nاز تکرار سوالات مشابه موارد زیر پرهیز کن:\n- ${params.excludeHints.slice(0, 15).join('\n- ')}`
      : '';

  const prompt = `با جستجو در منابع معتبر وب، دقیقاً ${params.count} سوال چهارگزینه‌ای اطلاعات عمومی در دسته «${targetCategory}» ${topicClause} طراحی کن.
${diffClause}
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
      "difficulty": "یکی از: آسان | متوسط | دشوار"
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
    .filter((s) => s.uri.startsWith('http'));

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

// Method 2: Free model gemini-3.5-flash-lite (separate free quota, structured schema)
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
  const ai = getAiClient();
  const targetCategory =
    params.category === 'ALL'
      ? 'موضوعات متنوع اطلاعات عمومی (تاریخ، علوم، جغرافیا، ادبیات، نجوم، طبیعت، اقتصاد و ورزش)'
      : params.category;

  const diffClause =
    params.difficulty !== 'ALL'
      ? `سطح سختی همه سوالات حتماً «${params.difficulty}» باشد.`
      : 'سوالات شامل ترکیبی از سطوح آسان، متوسط و دشوار باشند.';

  const topicClause = params.topic?.trim() ? `با محوریت «${params.topic.trim()}»` : '';
  const excludeSection =
    params.excludeHints && params.excludeHints.length > 0
      ? `\nسوالات تکراری با این فهرست نساز:\n- ${params.excludeHints.slice(0, 15).join('\n- ')}`
      : '';

  const contextBlock = params.contextNotes
    ? `\nبر اساس این اطلاعات مستندِ گردآوری‌شده سوالات را طراحی کن:\n${params.contextNotes}`
    : '';

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: `دقیقاً ${params.count} سوال چهارگزینه‌ای دقیق، مستند و جذاب اطلاعات عمومی به فارسی برای دسته «${targetCategory}» ${topicClause} بساز.
${diffClause}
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

// Method 3: Live Persian Wikipedia (fa.wikipedia.org) — works with Gemini enrichment OR directly without AI quota!
interface WikiSummary {
  title: string;
  extract: string;
  url: string;
}

async function fetchPersianWikipediaSummaries(topic: string | undefined, needed: number): Promise<WikiSummary[]> {
  const headers = {'User-Agent': 'DanaNamaKnowledgeApp/1.0'};
  const summaries: WikiSummary[] = [];
  const seenTitles = new Set<string>();

  if (topic && topic.trim().length > 0) {
    const searchUrl = `https://fa.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      topic.trim()
    )}&srlimit=${Math.min(12, needed * 3)}&format=json`;
    const searchRes = await fetch(searchUrl, {headers});
    if (searchRes.ok) {
      const searchJson = (await searchRes.json()) as {
        query?: {search?: Array<{title?: string}>};
      };
      const titles = (searchJson.query?.search ?? [])
        .map((item) => item.title)
        .filter((t): t is string => Boolean(t));

      for (const title of titles) {
        if (summaries.length >= needed) break;
        const sumRes = await fetch(
          `https://fa.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
          {headers}
        );
        if (!sumRes.ok) continue;
        const sumJson = (await sumRes.json()) as {
          type?: string;
          title?: string;
          extract?: string;
          content_urls?: {desktop?: {page?: string}};
        };
        if (
          sumJson.type === 'standard' &&
          sumJson.title &&
          sumJson.extract &&
          sumJson.extract.length > 70 &&
          !seenTitles.has(sumJson.title)
        ) {
          seenTitles.add(sumJson.title);
          summaries.push({
            title: sumJson.title,
            extract: sumJson.extract,
            url:
              sumJson.content_urls?.desktop?.page ||
              `https://fa.wikipedia.org/wiki/${encodeURIComponent(sumJson.title)}`,
          });
        }
      }
    }
  }

  // Fill remaining slots with live random encyclopedic articles from Persian Wikipedia
  let attempts = 0;
  while (summaries.length < needed && attempts < needed * 4) {
    attempts += 1;
    const res = await fetch('https://fa.wikipedia.org/api/rest_v1/page/random/summary', {headers});
    if (!res.ok) continue;
    const json = (await res.json()) as {
      type?: string;
      title?: string;
      extract?: string;
      content_urls?: {desktop?: {page?: string}};
    };
    if (
      json.type === 'standard' &&
      json.title &&
      json.extract &&
      json.extract.length > 80 &&
      !/^\d+$/.test(json.title) &&
      !json.title.includes('ابهام‌زدایی') &&
      !seenTitles.has(json.title)
    ) {
      seenTitles.add(json.title);
      summaries.push({
        title: json.title,
        extract: json.extract,
        url:
          json.content_urls?.desktop?.page ||
          `https://fa.wikipedia.org/wiki/${encodeURIComponent(json.title)}`,
      });
    }
  }

  return summaries;
}

function maskArticleTitleInExtract(extract: string, title: string): string {
  const cleanTitle = title.replace(/\s*\(.*?\)\s*/g, '').trim();
  const sentences = extract.split(/[.!؟\n]+/).map((s) => s.trim()).filter((s) => s.length > 20);
  const firstSentence = sentences[0] || extract.slice(0, 180);
  if (!cleanTitle || cleanTitle.length < 2) return firstSentence;
  const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return firstSentence.replace(new RegExp(escaped, 'g'), '«...»');
}

async function curateFromWikipediaFa(params: {
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
  allowAiEnrichment: boolean;
}) {
  const poolSize = Math.max(params.count + 4, 8);
  const articles = await fetchPersianWikipediaSummaries(params.topic, poolSize);
  if (articles.length < 4) {
    throw new Error('دریافت مقالات از ویکی‌پدیا فارسی با مشکل مواجه شد.');
  }

  const wikiSources = articles.slice(0, 8).map((a) => ({
    title: `ویکی‌پدیا فارسی: ${a.title}`,
    uri: a.url,
  }));

  if (params.allowAiEnrichment && process.env.GEMINI_API_KEY) {
    try {
      const notes = articles
        .slice(0, params.count + 2)
        .map((a, idx) => `${idx + 1}. عنوان: ${a.title}\nمتن: ${a.extract}\nلینک: ${a.url}`)
        .join('\n\n');

      const aiRes = await curateWithGeminiFlashLite({
        category: params.category,
        difficulty: params.difficulty,
        topic: params.topic,
        count: params.count,
        excludeHints: params.excludeHints,
        contextNotes: notes,
        contextSources: wikiSources,
        modelLabel: 'ویکی‌پدیا فارسی + Gemini 3.5 Flash Lite',
      });
      return {...aiRes, usedMethod: 'wikipedia-fa'};
    } catch (err) {
      if (!isQuotaExhaustedError(err)) {
        // Fall through to direct Wikipedia extraction
      }
    }
  }

  // Direct zero-quota Persian Wikipedia question synthesis using real encyclopedic articles
  const questions: CuratedQuestionOut[] = [];
  const limit = Math.min(params.count, articles.length);
  for (let i = 0; i < limit; i += 1) {
    const target = articles[i];
    const distractors = articles
      .filter((_, idx) => idx !== i)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map((a) => a.title);

    if (distractors.length < 3) continue;
    const clue = maskArticleTitleInExtract(target.extract, target.title);
    const shuffled = shuffleOptions(
      [target.title, distractors[0], distractors[1], distractors[2]],
      0
    );

    questions.push({
      category:
        params.category !== 'ALL' && CATEGORIES.includes(params.category as (typeof CATEGORIES)[number])
          ? params.category
          : CATEGORIES[i % CATEGORIES.length],
      questionText: `توصیف زیر در دانشنامه ویکی‌پدیا مربوط به کدام مدخل است؟\n«${clue}»`,
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation: target.extract.slice(0, 320),
      sourceName: `ویکی‌پدیا فارسی — ${target.title}`,
      sourceUrl: target.url,
      curatedBy: 'ویکی‌پدیا فارسی (مستقیم بدون مصرف سهمیه AI)',
      difficulty:
        params.difficulty !== 'ALL'
          ? params.difficulty
          : target.extract.length > 260
            ? 'متوسط'
            : 'آسان',
    });
  }

  return {questions, groundingSources: wikiSources, usedMethod: 'wikipedia-fa'};
}

// Method 4: Global Trivia APIs (The Trivia API + Open Trivia DB) with optional free AI Persian translation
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
  if (d === 'easy') return 'آسان';
  if (d === 'hard') return 'دشوار';
  return 'متوسط';
}

function mapTriviaCategory(cat: string): string {
  const c = cat.toLowerCase();
  if (c.includes('history')) return 'تاریخ و تمدن';
  if (c.includes('science') || c.includes('tech') || c.includes('math')) return 'علوم و فناوری';
  if (c.includes('geography')) return 'جغرافیا و ملل';
  if (c.includes('art') || c.includes('literature') || c.includes('music') || c.includes('film'))
    return 'ادبیات و هنر';
  if (c.includes('sport')) return 'ورزش و فرهنگ عمومی';
  if (c.includes('nature') || c.includes('animal')) return 'طبیعت و زیست‌شناسی';
  return 'ورزش و فرهنگ عمومی';
}

async function curateFromGlobalTrivia(params: {
  category: string;
  difficulty: string;
  count: number;
  excludeHints?: string[];
}) {
  const diffQuery =
    params.difficulty === 'آسان'
      ? '&difficulties=easy'
      : params.difficulty === 'متوسط'
        ? '&difficulties=medium'
        : params.difficulty === 'دشوار'
          ? '&difficulties=hard'
          : '';

  const rawItems: Array<{
    question: string;
    correct: string;
    incorrect: string[];
    category: string;
    difficulty: string;
    sourceName: string;
    sourceUrl: string;
  }> = [];

  try {
    const triviaRes = await fetch(
      `https://the-trivia-api.com/v2/questions?limit=${params.count}${diffQuery}`
    );
    if (triviaRes.ok) {
      const data = (await triviaRes.json()) as Array<{
        question?: {text?: string};
        correctAnswer?: string;
        incorrectAnswers?: string[];
        category?: string;
        difficulty?: string;
      }>;
      for (const item of data) {
        if (item.question?.text && item.correctAnswer && Array.isArray(item.incorrectAnswers) && item.incorrectAnswers.length === 3) {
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
  } catch {
    // fallback to OpenTDB below
  }

  if (rawItems.length === 0) {
    const otdbDiff =
      params.difficulty === 'آسان'
        ? '&difficulty=easy'
        : params.difficulty === 'متوسط'
          ? '&difficulty=medium'
          : params.difficulty === 'دشوار'
            ? '&difficulty=hard'
            : '';
    const otdbRes = await fetch(
      `https://opentdb.com/api.php?amount=${params.count}&type=multiple${otdbDiff}`
    );
    if (otdbRes.ok) {
      const json = (await otdbRes.json()) as {
        results?: Array<{
          question: string;
          correct_answer: string;
          incorrect_answers: string[];
          category: string;
          difficulty: string;
        }>;
      };
      for (const r of json.results ?? []) {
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
  }

  if (rawItems.length === 0) {
    throw new Error('امکان دریافت سوال از بانک‌های جهانی Trivia در این لحظه وجود نداشت.');
  }

  // Try free Gemini 3.5 Flash Lite to translate to fluent Persian & add explanation
  if (process.env.GEMINI_API_KEY) {
    try {
      const notes = rawItems
        .map(
          (item, i) =>
            `${i + 1}. دسته پیشنهادی: ${item.category} | سختی: ${item.difficulty} | سوال انگلیسی: ${item.question} | پاسخ صحیح: ${item.correct} | گزینه‌های غلط: ${item.incorrect.join(' / ')} | منبع: ${item.sourceName} (${item.sourceUrl})`
        )
        .join('\n');

      const translated = await curateWithGeminiFlashLite({
        category: params.category,
        difficulty: params.difficulty,
        count: rawItems.length,
        excludeHints: params.excludeHints,
        contextNotes: `این سوالات معتبر انگلیسی را به فارسی کاملاً روان و معیار ترجمه کن و برای هرکدام توضیح کوتاه فارسی بنویس:\n${notes}`,
        contextSources: [{title: rawItems[0].sourceName, uri: rawItems[0].sourceUrl}],
        modelLabel: `${rawItems[0].sourceName} + ترجمه Gemini 3.5 Flash Lite`,
      });
      return {...translated, usedMethod: 'global-trivia'};
    } catch {
      // Fall back to direct English trivia questions with shuffled options
    }
  }

  const questions: CuratedQuestionOut[] = rawItems.map((item) => {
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
      difficulty: params.difficulty !== 'ALL' ? params.difficulty : item.difficulty,
    };
  });

  return {
    questions,
    groundingSources: [{title: rawItems[0].sourceName, uri: rawItems[0].sourceUrl}],
    usedMethod: 'global-trivia',
  };
}

async function runMultiMethodCuration(params: {
  method: string;
  category: string;
  difficulty: string;
  topic?: string;
  count: number;
  excludeHints?: string[];
}) {
  if (params.method === 'gemini-hydrogen-search') {
    return curateWithGeminiHydrogenSearch(params);
  }
  if (params.method === 'gemini-flash-lite') {
    return curateWithGeminiFlashLite(params);
  }
  if (params.method === 'wikipedia-fa') {
    return curateFromWikipediaFa({...params, allowAiEnrichment: true});
  }
  if (params.method === 'global-trivia') {
    return curateFromGlobalTrivia(params);
  }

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
  for (const run of attempts) {
    try {
      return await run();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('گردآوری سوالات با روش‌های موجود ناموفق بود.');
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '8mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, timestamp: new Date().toISOString()});
  });

  // Network Synchronization API (supports LAN / multi-PC Windows clients)
  app.use('/api/sync', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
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

  app.post('/api/questions/curate', async (req, res) => {
    try {
      const body = req.body ?? {};
      const method = typeof body.method === 'string' ? body.method : 'auto-smart';
      const category = typeof body.category === 'string' ? body.category : 'ALL';
      const difficulty = typeof body.difficulty === 'string' ? body.difficulty : 'ALL';
      const topic = typeof body.topic === 'string' ? body.topic.slice(0, 120) : undefined;
      const requestedCount = Number(body.count ?? 5);
      const count = Number.isFinite(requestedCount)
        ? Math.min(8, Math.max(1, Math.trunc(requestedCount)))
        : 5;
      const excludeHints = Array.isArray(body.excludeHints)
        ? body.excludeHints.filter((x: unknown): x is string => typeof x === 'string').slice(0, 20)
        : [];

      const result = await runMultiMethodCuration({
        method,
        category,
        difficulty,
        topic,
        count,
        excludeHints,
      });

      res.json(result);
    } catch (error) {
      if (isQuotaExhaustedError(error)) {
        res.status(429).json({
          error:
            'سهمیه مدل هوش مصنوعی انتخاب‌شده موقتاً پر شده است. می‌توانید روش «ویکی‌پدیا فارسی زنده» یا «بانک جهانی Trivia» یا «هوشمند چندمدلی» را انتخاب کنید تا بدون محدودیت سهمیه سوال دریافت نمایید.',
        });
        return;
      }
      const message =
        error instanceof Error ? error.message : 'خطای غیرمنتظره در گردآوری سوالات رخ داد.';
      console.error('Curate error:', message);
      res.status(500).json({error: message});
    }
  });

  app.post('/api/questions/analyze', async (req, res) => {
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

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DanaNama server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
