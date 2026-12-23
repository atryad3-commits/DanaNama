/**
 * Shared Persian/Arabic text normalization, duplicate hashing, and hybrid similarity engine.
 * Pure TypeScript with zero browser/Node-only APIs so client UI, IndexedDB, Express server,
 * and LAN sync store all share identical deduplication guarantees.
 */

export const EXACT_SIMILARITY_THRESHOLD = 0.92;
export const HIGH_SIMILARITY_THRESHOLD = 0.72;

export type DuplicateMatchKind = 'none' | 'exact' | 'similar';

export interface DuplicateCandidateInput {
  id?: string;
  questionText: string;
  options?: readonly string[];
  correctIndex?: number;
  category?: string;
  hash?: string;
}

export interface QuestionFingerprint {
  normalizedText: string;
  hash: string;
  coreTokens: Set<string>;
  numbers: Set<string>;
  trigrams: Set<string>;
  normalizedOptions: string[];
  normalizedCorrectOption: string;
}

export interface DuplicateMatchResult<T extends DuplicateCandidateInput = DuplicateCandidateInput> {
  kind: DuplicateMatchKind;
  score: number; // 0..1
  matchedItem: T | null;
  reason: string;
  answerMatches: boolean;
}

export interface DuplicateGroup<T extends DuplicateCandidateInput = DuplicateCandidateInput> {
  id: string;
  kind: 'exact' | 'similar';
  maxScore: number;
  items: T[];
  recommendedKeepId: string;
  reason: string;
}

const DIGIT_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const PERSIAN_STOPWORDS = new Set([
  'از',
  'در',
  'به',
  'با',
  'برای',
  'که',
  'را',
  'این',
  'آن',
  'یک',
  'یا',
  'تا',
  'بر',
  'هم',
  'نیز',
  'اما',
  'ولی',
  'چون',
  'اگر',
  'پس',
  'است',
  'هست',
  'بود',
  'شد',
  'شده',
  'شود',
  'میشود',
  'میباشد',
  'باشد',
  'باشند',
  'هستند',
  'بودند',
  'دارد',
  'دارند',
  'داشت',
  'می',
  'ها',
  'های',
  'ترین',
  'تر',
  'چه',
  'چند',
  'کدام',
  'کدامیک',
  'چیست',
  'کیست',
  'کجاست',
  'چگونه',
  'چرا',
  'کجا',
  'آیا',
  'گزینه',
  'گزینهها',
  'عبارت',
  'عبارتند',
  'صحیح',
  'درست',
  'نادرست',
  'غلط',
  'زیر',
  'مورد',
  'نام',
  'نامیده',
  'معروف',
  'بنام',
  'به‌نام',
  'عنوان',
  'به‌عنوان',
  'نقش',
  'کدام‌یک',
  'شهر',
  'کشور',
  'شخص',
  'فرد',
  'واحد',
  'نوع',
  'سال',
  'what',
  'which',
  'who',
  'where',
  'when',
  'how',
  'the',
  'is',
  'are',
  'was',
  'were',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'and',
  'or',
  'a',
  'an',
]);

export function toAsciiDigits(input: string): string {
  return input.replace(/[۰-۹٠-٩]/g, (ch) => DIGIT_MAP[ch] ?? ch);
}

/**
 * Deeply normalizes Persian/Arabic/English text so equivalent spellings produce identical keys.
 */
export function normalizePersianText(input: string): string {
  if (!input || typeof input !== 'string') return '';
  return toAsciiDigits(input)
    .normalize('NFKC')
    // Strip diacritics / tashkeel & tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Normalize Arabic/variant letters to standard Persian forms
    .replace(/[\u064A\u0649\u06D0\u06D2]/g, 'ی') // ي ى ې ے -> ی
    .replace(/[\u0643\u06A9]/g, 'ک') // ك -> ک
    .replace(/[\u0629\u06C0]/g, 'ه') // ة ۀ -> ه
    .replace(/\u0624/g, 'و') // ؤ -> و
    .replace(/[\u0622\u0623\u0625\u0671]/g, 'ا') // آ أ إ ٱ -> ا
    .replace(/\u0626/g, 'ی') // ئ -> ی
    // Normalize directional marks, ZWNJ, and whitespace
    .replace(/[\u200B\u200D\u200E\u200F\uFEFF]/g, '')
    .replace(/\u200C+/g, ' ')
    // Strip punctuation while preserving letters, numbers, and math operators useful for formulas
    .replace(/[؟?!.,،؛:«»"'`’‘“”()[\]{}<>|\\/_—–…·•~#@^&*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeQuestionHash(questionText: string): string {
  return normalizePersianText(questionText);
}

function buildTrigrams(text: string): Set<string> {
  const compact = text.replace(/\s+/g, ' ').trim();
  const grams = new Set<string>();
  if (compact.length < 3) {
    if (compact) grams.add(compact);
    return grams;
  }
  for (let i = 0; i <= compact.length - 3; i += 1) {
    grams.add(compact.slice(i, i + 3));
  }
  return grams;
}

function extractNumbers(normalized: string): Set<string> {
  const nums = new Set<string>();
  const matches = normalized.match(/\d+/g);
  if (matches) {
    for (const m of matches) nums.add(m);
  }
  return nums;
}

function extractCoreTokens(normalized: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of normalized.split(' ')) {
    const t = raw.trim();
    if (!t || t.length < 2) continue;
    if (PERSIAN_STOPWORDS.has(t)) continue;
    // Strip light Persian plural suffixes to match "سیاره" ~ "سیارات" / "کتاب" ~ "کتابها"
    const stemmed =
      t.length > 4 && t.endsWith('های')
        ? t.slice(0, -3)
        : t.length > 4 && t.endsWith('ها')
          ? t.slice(0, -2)
          : t;
    if (stemmed.length >= 2 && !PERSIAN_STOPWORDS.has(stemmed)) {
      tokens.add(stemmed);
    }
  }
  return tokens;
}

export function computeQuestionFingerprint(item: DuplicateCandidateInput): QuestionFingerprint {
  const normalizedText = normalizePersianText(item.questionText);
  const hash = normalizedText;
  const normalizedOptions = Array.isArray(item.options)
    ? item.options.map((opt) => normalizePersianText(String(opt ?? '')))
    : [];
  const safeCorrectIdx =
    typeof item.correctIndex === 'number' &&
    Number.isInteger(item.correctIndex) &&
    item.correctIndex >= 0 &&
    item.correctIndex < normalizedOptions.length
      ? item.correctIndex
      : -1;
  const normalizedCorrectOption = safeCorrectIdx >= 0 ? normalizedOptions[safeCorrectIdx] : '';

  return {
    normalizedText,
    hash,
    coreTokens: extractCoreTokens(normalizedText),
    numbers: extractNumbers(normalizedText),
    trigrams: buildTrigrams(normalizedText),
    normalizedOptions,
    normalizedCorrectOption,
  };
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function diceSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) intersection += 1;
  }
  return (2 * intersection) / (a.size + b.size);
}

function hasConflictingNumbers(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 && b.size === 0) return false;
  if (a.size !== b.size) return a.size > 0 && b.size > 0;
  for (const num of a) {
    if (!b.has(num)) return true;
  }
  return false;
}

function countMatchingOptions(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b.filter(Boolean));
  let matches = 0;
  for (const opt of a) {
    if (opt && setB.has(opt)) matches += 1;
  }
  return matches;
}

export function compareQuestionFingerprints(
  fpA: QuestionFingerprint,
  fpB: QuestionFingerprint
): {kind: DuplicateMatchKind; score: number; answerMatches: boolean; reason: string} {
  if (!fpA.hash || !fpB.hash) {
    return {kind: 'none', score: 0, answerMatches: false, reason: ''};
  }

  const answerMatches = Boolean(
    fpA.normalizedCorrectOption &&
      fpB.normalizedCorrectOption &&
      (fpA.normalizedCorrectOption === fpB.normalizedCorrectOption ||
        diceSimilarity(
          buildTrigrams(fpA.normalizedCorrectOption),
          buildTrigrams(fpB.normalizedCorrectOption)
        ) >= 0.85)
  );

  if (fpA.hash === fpB.hash) {
    return {
      kind: 'exact',
      score: 1,
      answerMatches: answerMatches || (!fpA.normalizedCorrectOption && !fpB.normalizedCorrectOption),
      reason: 'متن سوال پس از نرمال‌سازی فارسی دقیقاً یکسان است.',
    };
  }

  const coreJaccard = jaccardSimilarity(fpA.coreTokens, fpB.coreTokens);
  const trigramDice = diceSimilarity(fpA.trigrams, fpB.trigrams);
  const optionsOverlap = countMatchingOptions(fpA.normalizedOptions, fpB.normalizedOptions);
  const hasBothAnswers = Boolean(fpA.normalizedCorrectOption && fpB.normalizedCorrectOption);
  const numbersConflict = hasConflictingNumbers(fpA.numbers, fpB.numbers);

  let score =
    0.5 * coreJaccard +
    0.32 * trigramDice +
    (answerMatches ? 0.18 : 0) +
    (optionsOverlap >= 2 ? Math.min(0.12, (optionsOverlap - 1) * 0.04) : 0);

  // Same-fact paraphrase detection (e.g., identical core keywords + identical correct answer)
  if (coreJaccard >= 0.85 && answerMatches && !numbersConflict) {
    score = Math.max(score, 0.94);
  }

  // Strong template protection: prevent flagging "capital of X" vs "capital of Y"
  if (hasBothAnswers && !answerMatches && coreJaccard < 0.85) {
    score *= 0.72;
  }

  // Different numbers/years (e.g., 1914 vs 1945) usually indicate distinct questions
  if (numbersConflict) {
    score *= 0.45;
  }

  score = Math.min(0.99, Math.max(0, Number(score.toFixed(3))));

  if (score >= EXACT_SIMILARITY_THRESHOLD && (answerMatches || optionsOverlap >= 3 || !hasBothAnswers)) {
    return {
      kind: 'exact',
      score,
      answerMatches,
      reason: answerMatches
        ? 'بازنویسی تقریباً یکسان از همان سوال با پاسخ صحیح مشابه.'
        : 'تشابه بسیار بالای متن و گزینه‌ها با سوال موجود.',
    };
  }

  if (score >= HIGH_SIMILARITY_THRESHOLD) {
    return {
      kind: 'similar',
      score,
      answerMatches,
      reason: answerMatches
        ? 'محتوای مشابه با پاسخ صحیح یکسان؛ لطفاً پیش از ثبت بررسی کنید.'
        : 'شباهت متنی بالا با یک سوال موجود در بانک.',
    };
  }

  return {kind: 'none', score, answerMatches, reason: ''};
}

export interface DuplicateIndex<T extends DuplicateCandidateInput> {
  byHash: Map<string, T>;
  byToken: Map<string, number[]>;
  byAnswer: Map<string, number[]>;
  entries: Array<{item: T; fp: QuestionFingerprint}>;
}

function indexEntryAt(
  index: DuplicateIndex<any>,
  entryIdx: number,
  fp: QuestionFingerprint
): void {
  for (const tok of fp.coreTokens) {
    let list = index.byToken.get(tok);
    if (!list) {
      list = [];
      index.byToken.set(tok, list);
    }
    list.push(entryIdx);
  }
  if (fp.normalizedCorrectOption) {
    let list = index.byAnswer.get(fp.normalizedCorrectOption);
    if (!list) {
      list = [];
      index.byAnswer.set(fp.normalizedCorrectOption, list);
    }
    list.push(entryIdx);
  }
}

export function buildDuplicateIndex<T extends DuplicateCandidateInput>(
  items: readonly T[]
): DuplicateIndex<T> {
  const index: DuplicateIndex<T> = {
    byHash: new Map<string, T>(),
    byToken: new Map<string, number[]>(),
    byAnswer: new Map<string, number[]>(),
    entries: [],
  };

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item.questionText?.trim()) continue;
    const fp = computeQuestionFingerprint(item);
    if (!fp.hash) continue;
    if (!index.byHash.has(fp.hash)) {
      index.byHash.set(fp.hash, item);
    }
    const idx = index.entries.length;
    index.entries.push({item, fp});
    indexEntryAt(index, idx, fp);
  }

  return index;
}

export function addToDuplicateIndex<T extends DuplicateCandidateInput>(
  index: DuplicateIndex<T>,
  item: T
): QuestionFingerprint {
  const fp = computeQuestionFingerprint(item);
  if (fp.hash) {
    if (!index.byHash.has(fp.hash)) {
      index.byHash.set(fp.hash, item);
    }
    const idx = index.entries.length;
    index.entries.push({item, fp});
    indexEntryAt(index, idx, fp);
  }
  return fp;
}

export function findDuplicateInIndex<T extends DuplicateCandidateInput>(
  candidate: DuplicateCandidateInput,
  index: DuplicateIndex<T>,
  options?: {excludeId?: string}
): DuplicateMatchResult<T> {
  const fp = computeQuestionFingerprint(candidate);
  if (!fp.hash) {
    return {kind: 'none', score: 0, matchedItem: null, reason: '', answerMatches: false};
  }

  const exactByHash = index.byHash.get(fp.hash);
  if (exactByHash && (!options?.excludeId || exactByHash.id !== options.excludeId)) {
    const comp = compareQuestionFingerprints(fp, computeQuestionFingerprint(exactByHash));
    return {
      kind: 'exact',
      score: 1,
      matchedItem: exactByHash,
      reason: comp.reason || 'متن سوال پس از نرمال‌سازی فارسی دقیقاً یکسان است.',
      answerMatches: comp.answerMatches,
    };
  }

  const totalEntries = index.entries.length;
  if (totalEntries === 0) {
    return {kind: 'none', score: 0, matchedItem: null, reason: '', answerMatches: false};
  }

  // Candidate pruning via inverted token + answer buckets:
  // turns O(11,000) scans per lookup into O(k) checking only plausible neighbors.
  const hitCounts = new Map<number, number>();
  const maxTokenBucket = Math.max(120, Math.floor(totalEntries * 0.08));

  if (fp.normalizedCorrectOption) {
    const ansList = index.byAnswer.get(fp.normalizedCorrectOption);
    if (ansList && ansList.length <= maxTokenBucket) {
      for (let i = 0; i < ansList.length; i += 1) {
        const idx = ansList[i];
        hitCounts.set(idx, (hitCounts.get(idx) ?? 0) + 2);
      }
    }
  }

  for (const tok of fp.coreTokens) {
    const tokList = index.byToken.get(tok);
    if (!tokList || tokList.length > maxTokenBucket) continue;
    for (let i = 0; i < tokList.length; i += 1) {
      const idx = tokList[i];
      hitCounts.set(idx, (hitCounts.get(idx) ?? 0) + 1);
    }
  }

  // Only examine candidates sharing at least 2 core tokens OR exact answer (or >=1 token for very short stems)
  const minHits = fp.coreTokens.size <= 2 ? 1 : 2;
  let best: DuplicateMatchResult<T> = {
    kind: 'none',
    score: 0,
    matchedItem: null,
    reason: '',
    answerMatches: false,
  };

  for (const [entryIdx, hits] of hitCounts.entries()) {
    if (hits < minHits) continue;
    const entry = index.entries[entryIdx];
    if (options?.excludeId && entry.item.id === options.excludeId) continue;
    const res = compareQuestionFingerprints(fp, entry.fp);
    if (res.kind !== 'none' && res.score > best.score) {
      best = {
        kind: res.kind,
        score: res.score,
        matchedItem: entry.item,
        reason: res.reason,
        answerMatches: res.answerMatches,
      };
      if (best.kind === 'exact' && best.score >= 0.99) break;
    }
  }

  return best;
}

export function findDuplicateMatch<T extends DuplicateCandidateInput>(
  candidate: DuplicateCandidateInput,
  existing: readonly T[],
  options?: {excludeId?: string}
): DuplicateMatchResult<T> {
  const index = buildDuplicateIndex(existing);
  return findDuplicateInIndex(candidate, index, options);
}

/**
 * Checks whether a question contains duplicate non-empty options internally.
 */
export function hasDuplicateInternalOptions(options: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const opt of options) {
    const norm = normalizePersianText(String(opt ?? ''));
    if (!norm) continue;
    if (seen.has(norm)) return true;
    seen.add(norm);
  }
  return false;
}

/**
 * Scans an existing bank and groups exact & high-similarity duplicate clusters using
 * inverted token/answer candidate pruning + Union-Find. Fast even at 11,000+ questions.
 */
export function scanDuplicateGroups<
  T extends DuplicateCandidateInput & {
    id: string;
    shownCount?: number;
    answerHistory?: readonly unknown[];
    explanation?: string;
    sourceUrl?: string;
    media?: unknown;
  },
>(questions: readonly T[]): DuplicateGroup<T>[] {
  const n = questions.length;
  if (n < 2) return [];

  const fps = new Array<QuestionFingerprint>(n);
  const hashBuckets = new Map<string, number[]>();
  const tokenBuckets = new Map<string, number[]>();
  const answerBuckets = new Map<string, number[]>();

  for (let i = 0; i < n; i += 1) {
    const fp = computeQuestionFingerprint(questions[i]);
    fps[i] = fp;
    if (!fp.hash) continue;

    let hb = hashBuckets.get(fp.hash);
    if (!hb) {
      hb = [];
      hashBuckets.set(fp.hash, hb);
    }
    hb.push(i);

    for (const tok of fp.coreTokens) {
      let tb = tokenBuckets.get(tok);
      if (!tb) {
        tb = [];
        tokenBuckets.set(tok, tb);
      }
      tb.push(i);
    }

    if (fp.normalizedCorrectOption) {
      let ab = answerBuckets.get(fp.normalizedCorrectOption);
      if (!ab) {
        ab = [];
        answerBuckets.set(fp.normalizedCorrectOption, ab);
      }
      ab.push(i);
    }
  }

  const parent = Array.from({length: n}, (_, i) => i);
  const edgeMaxScore = new Map<number, number>();
  const edgeHasExact = new Set<number>();
  const edgeReason = new Map<number, string>();

  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };

  const union = (a: number, b: number, score: number, isExact: boolean, reason: string) => {
    const ra = find(a);
    const rb = find(b);
    const root = ra === rb ? ra : Math.min(ra, rb);
    const other = root === ra ? rb : ra;
    if (ra !== rb) parent[other] = root;
    const prevScore = Math.max(edgeMaxScore.get(root) ?? 0, edgeMaxScore.get(other) ?? 0, score);
    edgeMaxScore.set(root, prevScore);
    if (isExact || edgeHasExact.has(root) || edgeHasExact.has(other)) {
      edgeHasExact.add(root);
    }
    if (!edgeReason.has(root) || isExact) {
      edgeReason.set(root, reason);
    }
  };

  // Pass 1: exact normalized hash buckets (O(N))
  for (const list of hashBuckets.values()) {
    if (list.length < 2) continue;
    for (let k = 1; k < list.length; k += 1) {
      union(list[0], list[k], 1, true, 'متن سوال پس از نرمال‌سازی فارسی دقیقاً یکسان است.');
    }
  }

  // Pass 2: inverted-index candidate pruning (avoids O(N^2) blowup on 11k+ questions)
  const maxTokenBucket = Math.max(80, Math.floor(n * 0.03));
  const maxAnswerBucket = Math.max(60, Math.floor(n * 0.02));
  const compared = new Set<number>();

  for (let i = 0; i < n; i += 1) {
    const fpI = fps[i];
    if (!fpI.hash) continue;
    const hitCounts = new Map<number, number>();

    if (fpI.normalizedCorrectOption) {
      const ab = answerBuckets.get(fpI.normalizedCorrectOption);
      if (ab && ab.length <= maxAnswerBucket) {
        for (let k = 0; k < ab.length; k += 1) {
          const j = ab[k];
          if (j <= i) continue;
          hitCounts.set(j, (hitCounts.get(j) ?? 0) + 2);
        }
      }
    }

    for (const tok of fpI.coreTokens) {
      const tb = tokenBuckets.get(tok);
      if (!tb || tb.length > maxTokenBucket) continue;
      for (let k = 0; k < tb.length; k += 1) {
        const j = tb[k];
        if (j <= i) continue;
        hitCounts.set(j, (hitCounts.get(j) ?? 0) + 1);
      }
    }

    const minHits = fpI.coreTokens.size <= 2 ? 1 : 2;
    for (const [j, hits] of hitCounts.entries()) {
      if (hits < minHits) continue;
      if (find(i) === find(j)) continue;
      const pairKey = i * n + j;
      if (compared.has(pairKey)) continue;
      compared.add(pairKey);

      const cmp = compareQuestionFingerprints(fpI, fps[j]);
      if (cmp.kind !== 'none') {
        union(i, j, cmp.score, cmp.kind === 'exact', cmp.reason);
      }
    }
  }

  const clusters = new Map<number, T[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    let list = clusters.get(root);
    if (!list) {
      list = [];
      clusters.set(root, list);
    }
    list.push(questions[i]);
  }

  const groups: DuplicateGroup<T>[] = [];
  for (const [root, items] of clusters.entries()) {
    if (items.length < 2) continue;
    const scored = [...items].sort((a, b) => {
      const scoreItem = (q: T) =>
        (q.answerHistory?.length ?? 0) * 100 +
        (q.shownCount ?? 0) * 10 +
        (q.media ? 25 : 0) +
        (q.sourceUrl ? 12 : 0) +
        Math.min(20, Math.floor((q.explanation?.length ?? 0) / 20));
      return scoreItem(b) - scoreItem(a);
    });
    const isExact = edgeHasExact.has(root);
    groups.push({
      id: `dup_${scored[0].id}`,
      kind: isExact ? 'exact' : 'similar',
      maxScore: edgeMaxScore.get(root) ?? 1,
      items: scored,
      recommendedKeepId: scored[0].id,
      reason:
        edgeReason.get(root) ??
        (isExact
          ? 'متن سوال دقیقاً یکسان است.'
          : 'شباهت متنی بالایی بین این سوالات شناسایی شد.'),
    });
  }

  return groups.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'exact' ? -1 : 1;
    return b.maxScore - a.maxScore;
  });
}
