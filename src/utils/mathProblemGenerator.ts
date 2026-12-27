/**
 * Deterministic parametric generator for authentic Persian "ریاضیات و منطق" questions.
 * Every problem has:
 * - Complete conceptual or word-problem stem (ZERO fill-in-the-blanks)
 * - Clean LaTeX formula rendered in `media.formulaLatex`
 * - Mathematically verified exact answer computed in code
 * - 3 realistic distractors derived from common student mistakes
 * - Clear step-by-step Persian explanation
 *
 * Pure TypeScript with zero browser/Node-only APIs.
 */

import {normalizePersianText} from './deduplication';
import {evaluateQuestionQuality} from './questionQuality';

export interface GeneratedMathQuestion {
  category: 'ریاضیات و منطق';
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  curatedBy: string;
  difficulty: string;
  media?: {
    formulaLatex?: string;
  };
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

function toFa(num: number | string): string {
  const raw = String(num);
  return raw.replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d).replace(/-/g, '−');
}

function formatMoneyFa(num: number): string {
  const formatted = Math.round(num).toLocaleString('en-US').replace(/,/g, '٬');
  return toFa(formatted);
}

function randInt(min: number, max: number, rng: () => number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function lcm(a: number, b: number): number {
  return Math.abs(a * b) / gcd(a, b);
}

function parseDifficultyTier(diff?: string): number | null {
  if (!diff || diff === 'ALL') return null;
  const ascii = diff.replace(/[۰-۹٠-٩]/g, (c) => {
    const p = '۰۱۲۳۴۵۶۷۸۹'.indexOf(c);
    if (p !== -1) return String(p);
    const a = '٠١٢٣٤٥٦٧٨٩'.indexOf(c);
    if (a !== -1) return String(a);
    return c;
  });
  const m = ascii.match(/\b(10|[1-9])\b/);
  return m ? Number(m[1]) : null;
}

function tierLabel(level: number): string {
  const clamped = Math.min(10, Math.max(1, Math.round(level)));
  return `سطح ${toFa(clamped)}`;
}

function shuffleWithCorrect(
  correct: string,
  distractors: string[],
  rng: () => number
): {options: [string, string, string, string]; correctIndex: number} | null {
  const unique: string[] = [correct];
  const seen = new Set<string>([normalizePersianText(correct)]);

  for (const d of distractors) {
    const trimmed = d.trim();
    const norm = normalizePersianText(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(trimmed);
    if (unique.length === 4) break;
  }

  if (unique.length !== 4) return null;

  const tagged = unique.map((text, idx) => ({text, isCorrect: idx === 0}));
  for (let i = tagged.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = tagged[i];
    tagged[i] = tagged[j];
    tagged[j] = tmp;
  }

  return {
    options: [tagged[0].text, tagged[1].text, tagged[2].text, tagged[3].text],
    correctIndex: tagged.findIndex((t) => t.isCorrect),
  };
}

function buildNumericDistractors(
  correct: number,
  candidates: number[],
  format: (n: number) => string,
  allowNegative = false
): string[] {
  const seen = new Set<string>([format(correct)]);
  const out: string[] = [];

  for (const raw of candidates) {
    const val = Math.round(raw * 100) / 100;
    if (!Number.isFinite(val)) continue;
    if (!allowNegative && val <= 0) continue;
    const text = format(val);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }

  // Deterministic fallback offsets if any candidate collided with correct
  const steps = [1, -1, 2, -2, 3, 4, 5, 10, -5, 6];
  for (const s of steps) {
    if (out.length >= 4) break;
    const val = correct + s;
    if (!allowNegative && val <= 0) continue;
    const text = format(val);
    if (!seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}

type ProblemFactory = (rng: () => number, targetTier: number | null) => GeneratedMathQuestion | null;

const PROBLEM_FACTORIES: Array<{minTier: number; maxTier: number; build: ProblemFactory}> = [
  // 1. Discount & Reverse Percentage
  {
    minTier: 1,
    maxTier: 5,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(2, 4, rng);
      const isReverse = tier >= 4 || (tier >= 3 && rng() > 0.45);
      const discountPct = pick([10, 15, 20, 25, 30, 40], rng);
      const unitBase = randInt(2, 12, rng) * 100; // in thousand tomans
      const original = unitBase;
      const finalPrice = (original * (100 - discountPct)) / 100;
      if (!Number.isInteger(finalPrice)) return null;

      if (isReverse) {
        const format = (n: number) => `${formatMoneyFa(n)} هزار تومان`;
        const distractors = buildNumericDistractors(
          original,
          [
            finalPrice * (1 + discountPct / 100), // classic mistake: add % to discounted price
            original + (original * discountPct) / 100,
            original - discountPct * 10,
            finalPrice + discountPct * 5,
          ],
          format
        );
        const packed = shuffleWithCorrect(format(original), distractors, rng);
        if (!packed) return null;
        return {
          category: 'ریاضیات و منطق',
          questionText: `قیمت یک کالا پس از ${toFa(discountPct)} درصد تخفیف به ${formatMoneyFa(finalPrice)} هزار تومان رسیده است. قیمت اصلی کالا پیش از تخفیف چقدر بوده است؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: پس از ${toFa(discountPct)}٪ تخفیف، قیمت پرداختی برابر ${toFa(100 - discountPct)}٪ قیمت اصلی است.\nگام ۲: ${toFa(finalPrice)} ÷ ${toFa((100 - discountPct) / 100)} = ${toFa(original)}.\nپاسخ: ${formatMoneyFa(original)} هزار تومان.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `P_0 = \\frac{${finalPrice}}{1 - ${discountPct}/100} = ${original}`},
        };
      }

      const format = (n: number) => `${formatMoneyFa(n)} هزار تومان`;
      const discountAmount = original - finalPrice;
      const distractors = buildNumericDistractors(
        finalPrice,
        [discountAmount, original - discountPct * 10, finalPrice + discountPct, original + discountAmount],
        format
      );
      const packed = shuffleWithCorrect(format(finalPrice), distractors, rng);
      if (!packed) return null;
      return {
        category: 'ریاضیات و منطق',
        questionText: `یک کتاب ${formatMoneyFa(original)} هزار تومان قیمت دارد. اگر فروشنده ${toFa(discountPct)} درصد تخفیف بدهد، مبلغ نهایی پرداختی چقدر خواهد بود؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: مقدار تخفیف برابر است با ${toFa(original)} × ${toFa(discountPct)}٪ = ${toFa(discountAmount)} هزار تومان.\nگام ۲: قیمت نهایی = ${toFa(original)} − ${toFa(discountAmount)} = ${toFa(finalPrice)} هزار تومان.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `P = ${original} \\times \\left(1 - \\frac{${discountPct}}{100}\\right) = ${finalPrice}`},
      };
    },
  },

  // 2. Arithmetic Progression (term & sum)
  {
    minTier: 2,
    maxTier: 7,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(3, 6, rng);
      const a1 = randInt(2, 18, rng);
      const d = randInt(2, 9, rng);
      const n = tier >= 5 ? randInt(10, 18, rng) : randInt(6, 11, rng);
      const an = a1 + (n - 1) * d;
      const sum = (n * (a1 + an)) / 2;
      const askSum = tier >= 5 || rng() > 0.55;

      const seqPreview = [a1, a1 + d, a1 + 2 * d, a1 + 3 * d].map((x) => toFa(x)).join('، ');
      if (askSum) {
        const format = (x: number) => toFa(x);
        const distractors = buildNumericDistractors(
          sum,
          [an * n, ((n - 1) * (a1 + an)) / 2, (n * (a1 + an + d)) / 2, sum - an],
          format
        );
        const packed = shuffleWithCorrect(format(sum), distractors, rng);
        if (!packed) return null;
        return {
          category: 'ریاضیات و منطق',
          questionText: `مجموع ${toFa(n)} جمله اول دنباله حسابی «${seqPreview}، ...» برابر با کدام عدد است؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: جمله اول a₁=${toFa(a1)} و قدر نسبت d=${toFa(d)} است.\nگام ۲: جمله ${toFa(n)}ام برابر ${toFa(a1)} + (${toFa(n)}−۱)×${toFa(d)} = ${toFa(an)} است.\nگام ۳: مجموع جملات برابر (${toFa(n)}×(${toFa(a1)}+${toFa(an)}))/۲ = ${toFa(sum)}.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `S_{${n}} = \\frac{${n}}{2}(${a1} + ${an}) = ${sum}`},
        };
      }

      const format = (x: number) => toFa(x);
      const distractors = buildNumericDistractors(
        an,
        [a1 + n * d, an - d, a1 + (n - 2) * d, a1 * n],
        format
      );
      const packed = shuffleWithCorrect(format(an), distractors, rng);
      if (!packed) return null;
      return {
        category: 'ریاضیات و منطق',
        questionText: `در دنباله حسابی «${seqPreview}، ...»، جمله ${toFa(n)}ام کدام عدد است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: اختلاف ثابت هر دو جمله متوالی برابر d = ${toFa(d)} است.\nگام ۲: با فرمول جمله عمومی داریم: ${toFa(a1)} + (${toFa(n)} − ۱) × ${toFa(d)} = ${toFa(an)}.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `a_n = a_1 + (n-1)d \\Rightarrow a_{${n}} = ${a1} + ${n - 1}(${d}) = ${an}`},
      };
    },
  },

  // 3. Linear Equation Word Problem / Algebra
  {
    minTier: 1,
    maxTier: 6,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(2, 5, rng);
      const x = randInt(3, 24, rng);
      const a = randInt(2, 7, rng);
      const b = randInt(2, 19, rng);
      const sign = rng() > 0.4 ? 1 : -1;
      const rhs = a * x + sign * b;
      const opFa = sign > 0 ? '+' : '−';
      const opLatex = sign > 0 ? '+' : '-';

      const format = (v: number) => toFa(v);
      const distractors = buildNumericDistractors(
        x,
        [
          Math.round((rhs + sign * b) / a), // wrong sign move
          x + 2,
          x - 1,
          rhs - sign * b, // forgot to divide by a
        ],
        format
      );
      const packed = shuffleWithCorrect(format(x), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `اگر ${toFa(a)} برابر یک عدد ${sign > 0 ? 'بعلاوه' : 'منهای'} ${toFa(b)} برابر با ${toFa(rhs)} شود، آن عدد کدام است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: معادله را تشکیل می‌دهیم: ${toFa(a)}x ${opFa} ${toFa(b)} = ${toFa(rhs)}.\nگام ۲: طرف ثابت را به سمت راست می‌بریم: ${toFa(a)}x = ${toFa(a * x)}.\nگام ۳: دو طرف را بر ${toFa(a)} تقسیم می‌کنیم: x = ${toFa(x)}.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `${a}x ${opLatex} ${b} = ${rhs} \\Rightarrow x = ${x}`},
      };
    },
  },

  // 4. Geometry: Pythagorean triple / Right Triangle & Rectangle/Trapezoid
  {
    minTier: 2,
    maxTier: 7,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(3, 6, rng);
      const mode = rng();

      if (mode < 0.45) {
        const baseTriples: Array<[number, number, number]> = [
          [3, 4, 5],
          [5, 12, 13],
          [8, 15, 17],
          [7, 24, 25],
        ];
        const [ta, tb, tc] = pick(baseTriples, rng);
        const k = randInt(1, 3, rng);
        const a = ta * k;
        const b = tb * k;
        const c = tc * k;
        const area = (a * b) / 2;

        const askArea = tier >= 4 && rng() > 0.45;
        if (askArea) {
          const format = (v: number) => `${toFa(v)} سانتی‌متر مربع`;
          const distractors = buildNumericDistractors(
            area,
            [a * b, (a * c) / 2, area + a, a + b + c],
            format
          );
          const packed = shuffleWithCorrect(format(area), distractors, rng);
          if (!packed) return null;
          return {
            category: 'ریاضیات و منطق',
            questionText: `در یک مثلث قائم‌الزاویه، طول یک ضلع زاویه قائمه ${toFa(a)} سانتی‌متر و طول وتر ${toFa(c)} سانتی‌متر است. مساحت این مثلث چقدر است؟`,
            options: packed.options,
            correctIndex: packed.correctIndex,
            explanation: `گام ۱: طبق قضیه فیثاغورس، ضلع قائم دوم برابر √(${toFa(c)}² − ${toFa(a)}²) = √${toFa(c * c - a * a)} = ${toFa(b)} است.\nگام ۲: مساحت مثلث قائم‌الزاویه برابر (${toFa(a)} × ${toFa(b)}) ÷ ۲ = ${toFa(area)} سانتی‌متر مربع است.`,
            sourceName: 'موتور محاسباتی تاییدشده دانانما',
            curatedBy: 'مولد قطعی ریاضیات و منطق',
            difficulty: tierLabel(tier),
            media: {formulaLatex: `b = \\sqrt{${c}^2 - ${a}^2} = ${b},\\quad A = \\frac{${a}\\times ${b}}{2} = ${area}`},
          };
        }

        const format = (v: number) => `${toFa(v)} سانتی‌متر`;
        const distractors = buildNumericDistractors(
          c,
          [a + b, Math.round(Math.sqrt(a + b)), c + k, c - k],
          format
        );
        const packed = shuffleWithCorrect(format(c), distractors, rng);
        if (!packed) return null;
        return {
          category: 'ریاضیات و منطق',
          questionText: `طول دو ضلع زاویه قائمه یک مثلث قائم‌الزاویه ${toFa(a)} و ${toFa(b)} سانتی‌متر است. طول وتر این مثلث چقدر است؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: طبق قضیه فیثاغورس داریم: c² = ${toFa(a)}² + ${toFa(b)}² = ${toFa(a * a)} + ${toFa(b * b)} = ${toFa(c * c)}.\nگام ۲: با جذر گرفتن از ${toFa(c * c)}، طول وتر برابر ${toFa(c)} سانتی‌متر به دست می‌آید.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `c = \\sqrt{${a}^2 + ${b}^2} = \\sqrt{${c * c}} = ${c}`},
        };
      }

      // Interior angles / Sum of polygon angles
      const sides = randInt(5, 12, rng);
      const sumAngles = (sides - 2) * 180;
      const polygonNames: Record<number, string> = {
        5: 'پنج‌ضلعی',
        6: 'شش‌ضلعی',
        7: 'هفت‌ضلعی',
        8: 'هشت‌ضلعی',
        9: 'نه‌ضلعی',
        10: 'ده‌ضلعی',
        11: 'یازده‌ضلعی',
        12: 'دوازده‌ضلعی',
      };
      const askEach = tier >= 4 && 360 % sides === 0;
      if (askEach) {
        const each = sumAngles / sides;
        const format = (v: number) => `${toFa(v)} درجه`;
        const distractors = buildNumericDistractors(
          each,
          [360 / sides, 180 - each, each + 12, each - 10],
          format
        );
        const packed = shuffleWithCorrect(format(each), distractors, rng);
        if (!packed) return null;
        return {
          category: 'ریاضیات و منطق',
          questionText: `اندازه هر زاویه داخلی یک ${polygonNames[sides]} منتظم چند درجه است؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: هر زاویه خارجی برابر ۳۶۰ ÷ ${toFa(sides)} = ${toFa(360 / sides)} درجه است.\nگام ۲: هر زاویه داخلی مکمل زاویه خارجی است: ۱۸۰ − ${toFa(360 / sides)} = ${toFa(each)} درجه.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `\\theta = \\frac{(${sides}-2)\\times 180^{\\circ}}{${sides}} = ${each}^{\\circ}`},
        };
      }

      const format = (v: number) => `${toFa(v)} درجه`;
      const distractors = buildNumericDistractors(
        sumAngles,
        [sides * 180, (sides - 3) * 180, (sides - 1) * 180, sumAngles + 90],
        format
      );
      const packed = shuffleWithCorrect(format(sumAngles), distractors, rng);
      if (!packed) return null;
      return {
        category: 'ریاضیات و منطق',
        questionText: `مجموع زوایای داخلی یک ${polygonNames[sides]} محدب چند درجه است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: هر nضلعی محدب به (n − ۲) مثلث تقسیم می‌شود.\nگام ۲: (${toFa(sides)} − ۲) × ۱۸۰ = ${toFa(sides - 2)} × ۱۸۰ = ${toFa(sumAngles)} درجه.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `S = (${sides}-2) \\times 180^{\\circ} = ${sumAngles}^{\\circ}`},
      };
    },
  },

  // 5. Work Rate / Combined Work
  {
    minTier: 4,
    maxTier: 8,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(5, 7, rng);
      const pairs: Array<[number, number]> = [
        [6, 12],
        [4, 12],
        [10, 15],
        [6, 3],
        [8, 24],
        [12, 24],
        [9, 18],
        [12, 6],
        [20, 5],
      ];
      const [a, b] = pick(pairs, rng);
      const combined = (a * b) / (a + b);
      if (!Number.isInteger(combined)) return null;

      const format = (v: number) => `${toFa(v)} ساعت`;
      const distractors = buildNumericDistractors(
        combined,
        [(a + b) / 2, a + b, Math.abs(a - b), combined + 1],
        format
      );
      const packed = shuffleWithCorrect(format(combined), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `شیر آب اول یک مخزن را به‌تنهایی در ${toFa(a)} ساعت و شیر آب دوم همان مخزن را در ${toFa(b)} ساعت پر می‌کند. اگر هر دو شیر هم‌زمان باز شوند، مخزن در چند ساعت پر می‌شود؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: نرخ پر کردن مشترک برابر مجموع نرخ دو شیر است: ۱/${toFa(a)} + ۱/${toFa(b)} = (${toFa(a + b)})/${toFa(a * b)} = ۱/${toFa(combined)}.\nگام ۲: با معکوس کردن نرخ مشترک، زمان لازم برابر ${toFa(combined)} ساعت است.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `\\frac{1}{T} = \\frac{1}{${a}} + \\frac{1}{${b}} \\Rightarrow T = ${combined}`},
      };
    },
  },

  // 6. Average Speed & Relative Motion
  {
    minTier: 3,
    maxTier: 7,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(4, 6, rng);
      const isMeeting = rng() > 0.5;
      if (isMeeting) {
        const v1 = randInt(45, 75, rng);
        const v2 = randInt(55, 95, rng);
        const t = randInt(2, 5, rng);
        const dist = (v1 + v2) * t;
        const format = (v: number) => `${toFa(v)} ساعت`;
        const distractors = buildNumericDistractors(
          t,
          [t + 1, t - 1, Math.round(dist / Math.max(10, Math.abs(v2 - v1))), t + 2],
          format
        );
        const packed = shuffleWithCorrect(format(t), distractors, rng);
        if (!packed) return null;
        return {
          category: 'ریاضیات و منطق',
          questionText: `دو خودرو از دو شهر به فاصله ${toFa(dist)} کیلومتر هم‌زمان با سرعت‌های ثابت ${toFa(v1)} و ${toFa(v2)} کیلومتر بر ساعت به سمت یکدیگر حرکت می‌کنند. آن‌ها پس از چند ساعت به هم می‌رسند؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: چون حرکت به سمت یکدیگر است، سرعت نسبی برابر مجموع سرعت‌هاست: ${toFa(v1)} + ${toFa(v2)} = ${toFa(v1 + v2)} کیلومتر بر ساعت.\nگام ۲: زمان برخورد برابر ${toFa(dist)} ÷ ${toFa(v1 + v2)} = ${toFa(t)} ساعت است.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `t = \\frac{${dist}}{${v1} + ${v2}} = ${t}`},
        };
      }

      // Harmonic mean speed for equal go-and-return distance
      const speedPairs: Array<[number, number]> = [
        [60, 40],
        [30, 60],
        [80, 120],
        [40, 120],
        [50, 75],
      ];
      const [s1, s2] = pick(speedPairs, rng);
      const avg = (2 * s1 * s2) / (s1 + s2);
      if (!Number.isInteger(avg)) return null;
      const arith = (s1 + s2) / 2;

      const format = (v: number) => `${toFa(v)} کیلومتر بر ساعت`;
      const distractors = buildNumericDistractors(
        avg,
        [arith, avg + 4, avg - 4, Math.min(s1, s2) + 2],
        format
      );
      const packed = shuffleWithCorrect(format(avg), distractors, rng);
      if (!packed) return null;
      return {
        category: 'ریاضیات و منطق',
        questionText: `اتومبیلی مسیر رفت بین دو شهر را با سرعت ثابت ${toFa(s1)} و همان مسیر برگشت را با سرعت ثابت ${toFa(s2)} کیلومتر بر ساعت می‌پیماید. سرعت متوسط کل سفر چقدر است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: برای مسافت‌های برابر رفت و برگشت، سرعت متوسط میانگین همساز است نه میانگین ساده.\nگام ۲: (۲ × ${toFa(s1)} × ${toFa(s2)}) ÷ (${toFa(s1)} + ${toFa(s2)}) = ${toFa(2 * s1 * s2)} ÷ ${toFa(s1 + s2)} = ${toFa(avg)} کیلومتر بر ساعت.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `\\bar{v} = \\frac{2 \\cdot ${s1} \\cdot ${s2}}{${s1} + ${s2}} = ${avg}`},
      };
    },
  },

  // 7. Probability (simplified fractions)
  {
    minTier: 3,
    maxTier: 7,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(4, 6, rng);
      const red = randInt(2, 6, rng);
      const blue = randInt(3, 7, rng);
      const green = randInt(1, 5, rng);
      const total = red + blue + green;
      const targetColor = pick(
        [
          {name: 'قرمز', count: red},
          {name: 'آبی', count: blue},
          {name: 'سبز', count: green},
        ],
        rng
      );

      const g = gcd(targetColor.count, total);
      const num = targetColor.count / g;
      const den = total / g;
      const fmtFrac = (n: number, d: number) => `${toFa(n)}/${toFa(d)}`;
      const correct = fmtFrac(num, den);

      const distractorsRaw = [
        [targetColor.count, total - targetColor.count],
        [Math.max(1, num + 1), den],
        [num, den + 1],
        [Math.max(1, total - targetColor.count), total],
        [num, Math.max(2, den - 1)],
      ];
      const distractors: string[] = [];
      for (const [rn, rd] of distractorsRaw) {
        if (rn <= 0 || rd <= 0) continue;
        const gg = gcd(rn, rd);
        const f = fmtFrac(rn / gg, rd / gg);
        if (f !== correct && !distractors.includes(f)) distractors.push(f);
      }
      const packed = shuffleWithCorrect(correct, distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `در یک کیسه ${toFa(red)} مهره قرمز، ${toFa(blue)} مهره آبی و ${toFa(green)} مهره سبز وجود دارد. اگر یک مهره به‌تصادف برداریم، احتمال اینکه ${targetColor.name} باشد کدام است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: کل مهره‌ها برابر ${toFa(red)} + ${toFa(blue)} + ${toFa(green)} = ${toFa(total)} عدد است.\nگام ۲: تعداد حالت‌های مطلوب برابر ${toFa(targetColor.count)} است.\nگام ۳: احتمال ساده شده برابر ${toFa(targetColor.count)}/${toFa(total)} = ${correct} است.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `P = \\frac{${targetColor.count}}{${total}} = \\frac{${num}}{${den}}`},
      };
    },
  },

  // 8. Combinatorics / Handshakes & Logic Counting
  {
    minTier: 3,
    maxTier: 8,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(4, 6, rng);
      const n = randInt(5, 16, rng);
      const handshakes = (n * (n - 1)) / 2;
      const format = (v: number) => `${toFa(v)} بار`;
      const distractors = buildNumericDistractors(
        handshakes,
        [n * (n - 1), n * n, ((n - 1) * (n - 2)) / 2, (n * (n + 1)) / 2],
        format
      );
      const packed = shuffleWithCorrect(format(handshakes), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `در یک نشست علمی ${toFa(n)} نفر حضور دارند و هر نفر دقیقاً یک بار با سایر حاضران دست می‌دهد. در مجموع چند بار دست دادن انجام می‌شود؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: هر یک از ${toFa(n)} نفر با ${toFa(n - 1)} نفر دیگر دست می‌دهد؛ پس حاصل‌ضرب ${toFa(n)}×${toFa(n - 1)} هر دست دادن را دو بار می‌شمارد.\nگام ۲: برای حذف شمارش مضاعف تقسیم بر ۲ می‌کنیم: (${toFa(n)}×${toFa(n - 1)}) ÷ ۲ = ${toFa(handshakes)} بار.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `\\binom{${n}}{2} = \\frac{${n} \\times ${n - 1}}{2} = ${handshakes}`},
      };
    },
  },

  // 9. Number Theory: LCM / GCD Synchronization
  {
    minTier: 2,
    maxTier: 6,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(3, 5, rng);
      const base = pick(
        [
          [4, 6],
          [6, 8],
          [6, 9],
          [8, 12],
          [10, 15],
          [12, 18],
          [12, 15],
          [9, 12],
          [15, 20],
        ],
        rng
      );
      const [a, b] = base;
      const sync = lcm(a, b);
      const g = gcd(a, b);

      const format = (v: number) => `${toFa(v)} دقیقه`;
      const distractors = buildNumericDistractors(
        sync,
        [a * b, a + b, sync * 2, g * (a / g)],
        format
      );
      const packed = shuffleWithCorrect(format(sync), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `دو چراغ راهنما به ترتیب هر ${toFa(a)} دقیقه و هر ${toFa(b)} دقیقه یک بار هم‌زمان چشمک می‌زنند. اگر اکنون با هم روشن شده باشند، چند دقیقه دیگر دوباره هم‌زمان روشن می‌شوند؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: زمان هم‌زمانی بعدی برابر کوچک‌ترین مضرب مشترک (ک.م.م) دو عدد ${toFa(a)} و ${toFa(b)} است.\nگام ۲: ب.م.م(${toFa(a)}، ${toFa(b)}) = ${toFa(g)}، پس ک.م.م برابر (${toFa(a)} × ${toFa(b)}) ÷ ${toFa(g)} = ${toFa(sync)} دقیقه است.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `\\mathrm{lcm}(${a},${b}) = \\frac{${a}\\times ${b}}{${g}} = ${sync}`},
      };
    },
  },

  // 10. Quadratic Roots / Vieta & Logarithms (Advanced tiers 6-10)
  {
    minTier: 6,
    maxTier: 10,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(7, 9, rng);
      if (rng() > 0.45) {
        const r1 = randInt(1, 9, rng);
        const r2 = randInt(2, 11, rng);
        const sumRoots = r1 + r2;
        const prodRoots = r1 * r2;
        const sumSquares = r1 * r1 + r2 * r2;

        const format = (v: number) => toFa(v);
        const distractors = buildNumericDistractors(
          sumSquares,
          [sumRoots * sumRoots, sumSquares + prodRoots, sumSquares - prodRoots, r1 * r2 * 2],
          format
        );
        const packed = shuffleWithCorrect(format(sumSquares), distractors, rng);
        if (!packed) return null;

        return {
          category: 'ریاضیات و منطق',
          questionText: `اگر x₁ و x₂ ریشه‌های معادله درجه دوم x² − ${toFa(sumRoots)}x + ${toFa(prodRoots)} = ۰ باشند، مقدار x₁² + x₂² برابر با کدام است؟`,
          options: packed.options,
          correctIndex: packed.correctIndex,
          explanation: `گام ۱: طبق روابط ویتا، مجموع ریشه‌ها x₁+x₂ = ${toFa(sumRoots)} و حاصل‌ضرب ریشه‌ها x₁x₂ = ${toFa(prodRoots)} است.\nگام ۲: با اتحاد داریم: x₁² + x₂² = (x₁ + x₂)² − ۲x₁x₂ = ${toFa(sumRoots * sumRoots)} − ${toFa(2 * prodRoots)} = ${toFa(sumSquares)}.`,
          sourceName: 'موتور محاسباتی تاییدشده دانانما',
          curatedBy: 'مولد قطعی ریاضیات و منطق',
          difficulty: tierLabel(tier),
          media: {formulaLatex: `x^2 - ${sumRoots}x + ${prodRoots} = 0 \\Rightarrow x_1^2 + x_2^2 = ${sumRoots}^2 - 2(${prodRoots}) = ${sumSquares}`},
        };
      }

      // Logarithm evaluation
      const base = pick([2, 3, 4, 5], rng);
      const expA = randInt(2, 4, rng);
      const expB = randInt(1, 3, rng);
      const valA = Math.pow(base, expA);
      const valB = Math.pow(base, expB);
      const ans = expA + expB;

      const format = (v: number) => toFa(v);
      const distractors = buildNumericDistractors(
        ans,
        [expA * expB, Math.max(1, expA - expB), ans + 1, ans + 2],
        format
      );
      const packed = shuffleWithCorrect(format(ans), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `مجموع لگاریتم ${toFa(valA)} در مبنای ${toFa(base)} و لگاریتم ${toFa(valB)} در مبنای ${toFa(base)} برابر با کدام عدد است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: چون ${toFa(base)} به توان ${toFa(expA)} برابر ${toFa(valA)} است، لگاریتم آن در مبنای ${toFa(base)} برابر ${toFa(expA)} می‌شود.\nگام ۲: چون ${toFa(base)} به توان ${toFa(expB)} برابر ${toFa(valB)} است، لگاریتم آن برابر ${toFa(expB)} است.\nگام ۳: مجموع دو مقدار برابر ${toFa(expA)} + ${toFa(expB)} = ${toFa(ans)} خواهد بود.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `\\log_{${base}}(${valA}) + \\log_{${base}}(${valB}) = ${expA} + ${expB} = ${ans}`},
      };
    },
  },

  // 11. Geometric Progression & Exponential Growth
  {
    minTier: 4,
    maxTier: 9,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(5, 7, rng);
      const a1 = randInt(2, 6, rng);
      const r = pick([2, 3], rng);
      const n = r === 2 ? randInt(4, 6, rng) : randInt(3, 4, rng);
      const an = a1 * Math.pow(r, n - 1);
      const preview = [a1, a1 * r, a1 * r * r].map((v) => toFa(v)).join('، ');

      const format = (v: number) => toFa(v);
      const distractors = buildNumericDistractors(
        an,
        [a1 * Math.pow(r, n), a1 + (n - 1) * (a1 * r - a1), an / r, an + a1 * r],
        format
      );
      const packed = shuffleWithCorrect(format(an), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `در یک دنباله هندسی که سه جمله اول آن «${preview}، ...» است، مقدار جمله ${toFa(n)}ام کدام است؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: نسبت مشترک دنباله برابر r = ${toFa(a1 * r)} ÷ ${toFa(a1)} = ${toFa(r)} است.\nگام ۲: طبق فرمول جمله عمومی دنباله هندسی داریم: ${toFa(a1)} × ${toFa(r)}^(${toFa(n)}−۱) = ${toFa(a1)} × ${toFa(Math.pow(r, n - 1))} = ${toFa(an)}.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `a_{${n}} = ${a1} \\cdot ${r}^{${n - 1}} = ${an}`},
      };
    },
  },

  // 12. Weighted Average / Age Logic Puzzle
  {
    minTier: 1,
    maxTier: 6,
    build: (rng, targetTier) => {
      const tier = targetTier ?? randInt(2, 5, rng);
      const childAge = randInt(4, 14, rng);
      const mult = randInt(3, 5, rng);
      const parentAge = childAge * mult;
      const years = randInt(2, 10, rng);
      const sumLater = parentAge + childAge + 2 * years;

      const format = (v: number) => `${toFa(v)} سال`;
      const distractors = buildNumericDistractors(
        sumLater,
        [parentAge + childAge + years, parentAge + childAge, sumLater + years, parentAge + years],
        format
      );
      const packed = shuffleWithCorrect(format(sumLater), distractors, rng);
      if (!packed) return null;

      return {
        category: 'ریاضیات و منطق',
        questionText: `اکنون سن پدر ${toFa(mult)} برابر سن فرزندش است و سن فرزند ${toFa(childAge)} سال است. مجموع سن آن دو پس از گذشت ${toFa(years)} سال چند سال خواهد بود؟`,
        options: packed.options,
        correctIndex: packed.correctIndex,
        explanation: `گام ۱: سن فعلی پدر برابر ${toFa(mult)} × ${toFa(childAge)} = ${toFa(parentAge)} سال است.\nگام ۲: پس از ${toFa(years)} سال، به سن هر دو نفر ${toFa(years)} سال اضافه می‌شود (در مجموع ${toFa(2 * years)} سال).\nگام ۳: (${toFa(parentAge)} + ${toFa(childAge)}) + ${toFa(2 * years)} = ${toFa(sumLater)} سال.`,
        sourceName: 'موتور محاسباتی تاییدشده دانانما',
        curatedBy: 'مولد قطعی ریاضیات و منطق',
        difficulty: tierLabel(tier),
        media: {formulaLatex: `(${parentAge} + ${childAge}) + 2(${years}) = ${sumLater}`},
      };
    },
  },
];

export function generateMathLogicQuestions(params: {
  count: number;
  difficulty?: string;
  excludeHashes?: Set<string>;
  rng?: () => number;
}): GeneratedMathQuestion[] {
  const rng = params.rng ?? Math.random;
  const targetTier = parseDifficultyTier(params.difficulty);
  const results: GeneratedMathQuestion[] = [];
  const seenLocal = new Set<string>();
  const exclude = params.excludeHashes ?? new Set<string>();

  const eligibleFactories =
    targetTier === null
      ? PROBLEM_FACTORIES
      : PROBLEM_FACTORIES.filter((f) => targetTier >= f.minTier && targetTier <= f.maxTier);
  const pool = eligibleFactories.length > 0 ? eligibleFactories : PROBLEM_FACTORIES;

  const maxAttempts = Math.max(40, params.count * 12);
  let attempts = 0;

  // Cycle factories in randomized order for strong topic variety
  let queue: ProblemFactory[] = [];

  while (results.length < params.count && attempts < maxAttempts) {
    attempts += 1;
    if (queue.length === 0) {
      queue = [...pool]
        .sort(() => rng() - 0.5)
        .map((entry) => entry.build);
    }
    const build = queue.pop();
    if (!build) continue;

    const candidate = build(rng, targetTier);
    if (!candidate) continue;

    const hash = normalizePersianText(candidate.questionText);
    if (!hash || seenLocal.has(hash) || exclude.has(hash)) continue;

    const quality = evaluateQuestionQuality(candidate);
    if (!quality.isValid) continue;

    seenLocal.add(hash);
    results.push(candidate);
  }

  return results;
}
