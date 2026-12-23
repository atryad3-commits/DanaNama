/**
 * Shared smart Persian/Arabic search engine, pre-normalized index builder, and safe
 * React-friendly highlight segmenter for DanaNama (optimized for 11,000+ questions).
 */

import {DifficultyLevel, KnowledgeQuestion, QuestionCategory} from '../types/knowledge';
import {normalizePersianText, toAsciiDigits} from './deduplication';
import {
  isExactQuestionCodeMatch,
  parseQuestionCodeNumber,
} from './questionCode';

export type SearchScope =
  | 'all'
  | 'code'
  | 'question'
  | 'options'
  | 'explanation'
  | 'source';

export type SearchSortMode =
  | 'relevance'
  | 'code-asc'
  | 'code-desc'
  | 'updated-desc'
  | 'most-mistakes';

export type SearchMatchField =
  | 'code'
  | 'legacyCode'
  | 'question'
  | 'options'
  | 'explanation'
  | 'source';

export const SEARCH_FIELD_LABELS: Record<SearchMatchField, string> = {
  code: 'کد اختصاصی',
  legacyCode: 'کد قبلی',
  question: 'متن سوال',
  options: 'گزینه‌ها',
  explanation: 'توضیح',
  source: 'منبع',
};

export interface IndexedQuestionSearchEntry {
  question: KnowledgeQuestion;
  codeNumber: number;
  codeCompact: string;
  legacyCodesCompact: string[];
  questionNorm: string;
  optionsNorm: string;
  explanationNorm: string;
  sourceNorm: string;
  categoryNorm: string;
  combinedNorm: string;
  updatedAtMs: number;
  mistakeCount: number;
}

export interface SearchResultItem {
  question: KnowledgeQuestion;
  score: number;
  matchedFields: SearchMatchField[];
  codeNumber: number;
}

export interface QuestionSearchOptions {
  scope?: SearchScope;
  category?: QuestionCategory | 'ALL';
  difficulty?: DifficultyLevel | 'ALL';
  sort?: SearchSortMode;
  limit?: number;
}

/**
 * Builds an in-memory pre-normalized search index once per question bank mutation
 * so keystrokes never re-normalize 11,000+ Persian question strings.
 */
export function buildQuestionSearchIndex(
  questions: readonly KnowledgeQuestion[]
): IndexedQuestionSearchEntry[] {
  const index: IndexedQuestionSearchEntry[] = new Array(questions.length);

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const questionNorm = normalizePersianText(q.questionText);
    const optionsNorm = normalizePersianText(q.options.join(' '));
    const explanationNorm = normalizePersianText(q.explanation || '');
    const sourceNorm = normalizePersianText(q.sourceName || '');
    const categoryNorm = normalizePersianText(q.category || '');

    let mistakeCount = 0;
    const history = q.answerHistory;
    for (let j = 0; j < history.length; j += 1) {
      if (!history[j].isCorrect) mistakeCount += 1;
    }

    const parsedCode = parseQuestionCodeNumber(q.code);
    const updatedMs = Date.parse(q.updatedAt || q.createdAt || '') || 0;
    const codeCompact = (q.code || '').toUpperCase().replace(/[\s_-]+/g, '');
    const legacyCodesCompact = q.legacyCodes
      ? q.legacyCodes.map((c) => c.toUpperCase().replace(/[\s_-]+/g, ''))
      : [];

    index[i] = {
      question: q,
      codeNumber: parsedCode ?? Number.MAX_SAFE_INTEGER,
      codeCompact,
      legacyCodesCompact,
      questionNorm,
      optionsNorm,
      explanationNorm,
      sourceNorm,
      categoryNorm,
      combinedNorm: `${questionNorm} ${optionsNorm} ${explanationNorm} ${sourceNorm} ${categoryNorm}`,
      updatedAtMs: updatedMs,
      mistakeCount,
    };
  }

  return index;
}

function getQueryTerms(normalizedQuery: string): string[] {
  if (!normalizedQuery) return [];
  const rawTerms = normalizedQuery.split(' ');
  const unique: string[] = [];
  for (let i = 0; i < rawTerms.length; i += 1) {
    const t = rawTerms[i].trim();
    if (t && !unique.includes(t)) {
      unique.push(t);
    }
  }
  return unique;
}

function allTermsIncluded(haystack: string, terms: readonly string[]): boolean {
  for (let i = 0; i < terms.length; i += 1) {
    if (!haystack.includes(terms[i])) return false;
  }
  return true;
}

function compareBySort(
  a: SearchResultItem,
  b: SearchResultItem,
  sort: SearchSortMode,
  entryById: Map<string, IndexedQuestionSearchEntry>
): number {
  if (sort === 'relevance' && a.score !== b.score) {
    return b.score - a.score;
  }
  if (sort === 'code-asc') {
    if (a.codeNumber !== b.codeNumber) return a.codeNumber - b.codeNumber;
    return a.question.id.localeCompare(b.question.id);
  }
  if (sort === 'code-desc') {
    if (a.codeNumber !== b.codeNumber) return b.codeNumber - a.codeNumber;
    return b.question.id.localeCompare(a.question.id);
  }
  if (sort === 'updated-desc') {
    const ea = entryById.get(a.question.id)?.updatedAtMs ?? 0;
    const eb = entryById.get(b.question.id)?.updatedAtMs ?? 0;
    if (ea !== eb) return eb - ea;
  }
  if (sort === 'most-mistakes') {
    const ma = entryById.get(a.question.id)?.mistakeCount ?? 0;
    const mb = entryById.get(b.question.id)?.mistakeCount ?? 0;
    if (ma !== mb) return mb - ma;
  }
  // Tie-breaker: newest/code
  if (a.codeNumber !== b.codeNumber) return a.codeNumber - b.codeNumber;
  return 0;
}

export function searchQuestionsInIndex(
  index: readonly IndexedQuestionSearchEntry[],
  rawQuery: string,
  options: QuestionSearchOptions = {}
): SearchResultItem[] {
  const scope: SearchScope = options.scope ?? 'all';
  const category = options.category ?? 'ALL';
  const difficulty = options.difficulty ?? 'ALL';
  const sort: SearchSortMode = options.sort ?? 'relevance';
  const limit = options.limit;

  const trimmed = rawQuery.trim();
  const hasQuery = trimmed.length > 0;
  const normQuery = hasQuery ? normalizePersianText(trimmed) : '';
  const terms = getQueryTerms(normQuery);
  const queryCodeNumber = hasQuery ? parseQuestionCodeNumber(trimmed) : null;
  const queryCodeCompact = hasQuery
    ? toAsciiDigits(trimmed)
        .trim()
        .toUpperCase()
        .replace(/^#/, '')
        .replace(/^Q=/, '')
        .replace(/[\s_-]+/g, '')
    : '';
  const checkPartialCode = queryCodeCompact.length >= 2 && /[0-9A-Z]/.test(queryCodeCompact);

  const results: SearchResultItem[] = [];
  const needEntryLookup = sort === 'updated-desc' || sort === 'most-mistakes';
  const entryById = needEntryLookup ? new Map<string, IndexedQuestionSearchEntry>() : null;

  for (let i = 0; i < index.length; i += 1) {
    const entry = index[i];
    const q = entry.question;

    if (category !== 'ALL' && q.category !== category) continue;
    if (difficulty !== 'ALL' && q.difficulty !== difficulty) continue;

    if (!hasQuery) {
      if (entryById) entryById.set(q.id, entry);
      results.push({
        question: q,
        score: 0,
        matchedFields: [],
        codeNumber: entry.codeNumber,
      });
      continue;
    }

    const matchedFields: SearchMatchField[] = [];
    let score = 0;

    // 1. Code matching (current code + merged legacyCodes)
    if (scope === 'all' || scope === 'code') {
      const exactMain =
        queryCodeNumber !== null && entry.codeNumber === queryCodeNumber;
      const exactAny =
        exactMain ||
        (queryCodeNumber !== null &&
          entry.legacyCodesCompact.length > 0 &&
          isExactQuestionCodeMatch(q, trimmed));
      if (exactMain) {
        score += 1200;
        matchedFields.push('code');
      } else if (exactAny) {
        score += 1050;
        matchedFields.push('legacyCode');
      } else if (checkPartialCode) {
        if (entry.codeCompact && entry.codeCompact.includes(queryCodeCompact)) {
          score += 650;
          matchedFields.push('code');
        } else if (entry.legacyCodesCompact.length > 0) {
          for (let lc = 0; lc < entry.legacyCodesCompact.length; lc += 1) {
            if (entry.legacyCodesCompact[lc].includes(queryCodeCompact)) {
              score += 600;
              matchedFields.push('legacyCode');
              break;
            }
          }
        }
      }
    }

    // If scope is strictly 'code', skip text matching
    if (scope === 'code') {
      if (score > 0) {
        if (entryById) entryById.set(q.id, entry);
        results.push({question: q, score, matchedFields, codeNumber: entry.codeNumber});
      }
      continue;
    }

    // 2. Smart Persian normalized text matching
    if (terms.length > 0) {
      if (scope === 'all') {
        const matchesCombined = allTermsIncluded(entry.combinedNorm, terms);
        if (matchesCombined) {
          if (entry.questionNorm.includes(normQuery)) {
            score += 360;
            matchedFields.push('question');
          } else if (allTermsIncluded(entry.questionNorm, terms)) {
            score += 240;
            matchedFields.push('question');
          }

          if (entry.optionsNorm.includes(normQuery)) {
            score += 180;
            matchedFields.push('options');
          } else if (allTermsIncluded(entry.optionsNorm, terms)) {
            score += 110;
            matchedFields.push('options');
          }

          if (entry.explanationNorm.includes(normQuery)) {
            score += 120;
            matchedFields.push('explanation');
          } else if (allTermsIncluded(entry.explanationNorm, terms)) {
            score += 75;
            matchedFields.push('explanation');
          }

          if (entry.sourceNorm.includes(normQuery)) {
            score += 100;
            matchedFields.push('source');
          } else if (allTermsIncluded(entry.sourceNorm, terms)) {
            score += 65;
            matchedFields.push('source');
          }

          // Cross-field match bonus (e.g. one word in stem, another in option)
          if (score === 0) {
            score += 45;
            for (let t = 0; t < terms.length; t += 1) {
              const term = terms[t];
              if (entry.questionNorm.includes(term) && !matchedFields.includes('question')) {
                matchedFields.push('question');
              } else if (entry.optionsNorm.includes(term) && !matchedFields.includes('options')) {
                matchedFields.push('options');
              } else if (
                entry.explanationNorm.includes(term) &&
                !matchedFields.includes('explanation')
              ) {
                matchedFields.push('explanation');
              } else if (entry.sourceNorm.includes(term) && !matchedFields.includes('source')) {
                matchedFields.push('source');
              }
            }
          }
        }
      } else if (scope === 'question') {
        if (allTermsIncluded(entry.questionNorm, terms)) {
          score += entry.questionNorm.includes(normQuery) ? 360 : 220;
          matchedFields.push('question');
        }
      } else if (scope === 'options') {
        if (allTermsIncluded(entry.optionsNorm, terms)) {
          score += entry.optionsNorm.includes(normQuery) ? 260 : 150;
          matchedFields.push('options');
        }
      } else if (scope === 'explanation') {
        if (allTermsIncluded(entry.explanationNorm, terms)) {
          score += entry.explanationNorm.includes(normQuery) ? 240 : 130;
          matchedFields.push('explanation');
        }
      } else if (scope === 'source') {
        if (allTermsIncluded(entry.sourceNorm, terms)) {
          score += entry.sourceNorm.includes(normQuery) ? 240 : 130;
          matchedFields.push('source');
        }
      }
    }

    if (score > 0) {
      if (entryById) entryById.set(q.id, entry);
      results.push({
        question: q,
        score,
        matchedFields,
        codeNumber: entry.codeNumber,
      });
    }
  }

  const effectiveSort: SearchSortMode =
    !hasQuery && sort === 'relevance' ? 'code-asc' : sort;

  results.sort((a, b) =>
    compareBySort(a, b, effectiveSort, entryById ?? new Map<string, IndexedQuestionSearchEntry>())
  );

  if (typeof limit === 'number' && limit > 0 && results.length > limit) {
    return results.slice(0, limit);
  }
  return results;
}

/**
 * Character-level normalizer for safe highlighting so Arabic ي/ك, diacritics, ZWNJ,
 * and Persian digits match cleanly while preserving original text indices.
 */
function normalizeCharForHighlight(ch: string): string {
  const code = ch.charCodeAt(0);
  // Skip combining diacritics, tatweel, bidi marks
  if (
    (code >= 0x064b && code <= 0x065f) ||
    code === 0x0670 ||
    code === 0x0640 ||
    code === 0x200b ||
    code === 0x200d ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0xfeff
  ) {
    return '';
  }
  if (code === 0x200c) return ' ';
  const ascii = toAsciiDigits(ch);
  if (ascii === 'ي' || ascii === 'ى' || ascii === 'ې' || ascii === 'ے' || ascii === 'ئ') {
    return 'ی';
  }
  if (ascii === 'ك' || ascii === 'ک') return 'ک';
  if (ascii === 'ة' || ascii === 'ۀ') return 'ه';
  if (ascii === 'ؤ') return 'و';
  if (ascii === 'آ' || ascii === 'أ' || ascii === 'إ' || ascii === 'ٱ') return 'ا';
  return ascii.toLowerCase();
}

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

/**
 * Splits text into plain & matched segments safely for React rendering (zero raw HTML).
 */
export function splitHighlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  if (!text) return [];
  const normQuery = normalizePersianText(rawQuery);
  if (!normQuery || normQuery.length < 2) {
    return [{text, matched: false}];
  }
  const terms = getQueryTerms(normQuery).filter((t) => t.length >= 2);
  if (terms.length === 0) {
    return [{text, matched: false}];
  }

  // Build normalized string with origin index map back to `text`
  const normChars: string[] = [];
  const originIdx: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const mapped = normalizeCharForHighlight(text[i]);
    for (let k = 0; k < mapped.length; k += 1) {
      normChars.push(mapped[k]);
      originIdx.push(i);
    }
  }
  const normText = normChars.join('');

  const matchMask = new Uint8Array(text.length);
  let hasAnyMatch = false;

  for (let t = 0; t < terms.length; t += 1) {
    const term = terms[t];
    let from = 0;
    while (from < normText.length) {
      const idx = normText.indexOf(term, from);
      if (idx === -1) break;
      const startOrig = originIdx[idx];
      const endOrig = originIdx[idx + term.length - 1] ?? startOrig;
      for (let p = startOrig; p <= endOrig && p < text.length; p += 1) {
        matchMask[p] = 1;
      }
      hasAnyMatch = true;
      from = idx + term.length;
    }
  }

  if (!hasAnyMatch) {
    return [{text, matched: false}];
  }

  const segments: HighlightSegment[] = [];
  let segStart = 0;
  let segMatched = matchMask[0] === 1;
  for (let i = 1; i < text.length; i += 1) {
    const isMatched = matchMask[i] === 1;
    if (isMatched !== segMatched) {
      segments.push({text: text.slice(segStart, i), matched: segMatched});
      segStart = i;
      segMatched = isMatched;
    }
  }
  segments.push({text: text.slice(segStart), matched: segMatched});
  return segments;
}
