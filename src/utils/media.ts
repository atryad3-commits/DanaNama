import {QuestionChartPoint, QuestionChartSpec, QuestionChartType, QuestionMedia} from '../types/knowledge';

const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function sanitizeImageSource(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.toLowerCase().startsWith('data:')) {
    if (trimmed.length > 900_000) return undefined;
    return SAFE_DATA_IMAGE_REGEX.test(trimmed) ? trimmed.replace(/\s+/g, '') : undefined;
  }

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

export function sanitizeQuestionMedia(raw: unknown): QuestionMedia | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;

  const formulaLatex =
    typeof obj.formulaLatex === 'string' && obj.formulaLatex.trim()
      ? obj.formulaLatex.trim().slice(0, 1500)
      : undefined;

  const imageUrl = sanitizeImageSource(obj.imageUrl);
  const imageCaption =
    imageUrl && typeof obj.imageCaption === 'string' && obj.imageCaption.trim()
      ? obj.imageCaption.trim().slice(0, 300)
      : undefined;

  let chart: QuestionChartSpec | undefined;
  if (obj.chart && typeof obj.chart === 'object') {
    const c = obj.chart as Record<string, unknown>;
    const rawType = typeof c.type === 'string' ? c.type : '';
    const allowedTypes: QuestionChartType[] = ['bar', 'line', 'pie', 'function'];
    if (allowedTypes.includes(rawType as QuestionChartType)) {
      const type = rawType as QuestionChartType;
      const title =
        typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 160) : undefined;
      const xLabel =
        typeof c.xLabel === 'string' && c.xLabel.trim() ? c.xLabel.trim().slice(0, 80) : undefined;
      const yLabel =
        typeof c.yLabel === 'string' && c.yLabel.trim() ? c.yLabel.trim().slice(0, 80) : undefined;

      if (type === 'function') {
        const expression =
          typeof c.expression === 'string' && c.expression.trim()
            ? c.expression.trim().slice(0, 200)
            : '';
        if (expression) {
          const rawMin = typeof c.xMin === 'number' && Number.isFinite(c.xMin) ? c.xMin : -5;
          const rawMax = typeof c.xMax === 'number' && Number.isFinite(c.xMax) ? c.xMax : 5;
          const xMin = Math.max(-1000, Math.min(1000, rawMin));
          const xMax = Math.max(xMin + 0.1, Math.min(1000, rawMax));
          chart = {type, title, xLabel, yLabel, expression, xMin, xMax};
        }
      } else {
        const rawPoints = Array.isArray(c.points) ? c.points.slice(0, 24) : [];
        const points: QuestionChartPoint[] = [];
        for (const pt of rawPoints) {
          if (!pt || typeof pt !== 'object') continue;
          const p = pt as Record<string, unknown>;
          const label = typeof p.label === 'string' ? p.label.trim().slice(0, 80) : '';
          const value = Number(p.value);
          if (label && Number.isFinite(value)) {
            points.push({label, value});
          }
        }
        if (points.length >= 2) {
          chart = {type, title, xLabel, yLabel, points};
        }
      }
    }
  }

  if (!formulaLatex && !imageUrl && !chart) {
    return undefined;
  }

  return {
    formulaLatex,
    imageUrl,
    imageCaption,
    chart,
  };
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1100
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('فایل انتخاب‌شده باید یک تصویر معتبر (PNG، JPG یا WebP) باشد.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('حجم فایل تصویر نباید بیشتر از ۱۲ مگابایت باشد.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('امکان خواندن تصویر انتخاب‌شده وجود ندارد.'));
      el.src = objectUrl;
    });

    let {width, height} = img;
    if (width <= 0 || height <= 0) {
      throw new Error('ابعاد تصویر معتبر نیست.');
    }
    if (width > maxDimension || height > maxDimension) {
      const ratio = Math.min(maxDimension / width, maxDimension / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('مرورگر امکان پردازش تصویر را پشتیبانی نمی‌کند.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    const preferPng = file.type === 'image/png';
    let dataUrl = preferPng
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/webp', 0.86);

    if (dataUrl.length > 750_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    }
    if (dataUrl.length > 850_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }

    const sanitized = sanitizeImageSource(dataUrl);
    if (!sanitized) {
      throw new Error('اندازه تصویر پس از فشرده‌سازی همچنان بیش از حد بزرگ است.');
    }
    return sanitized;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

type Token =
  | {kind: 'num'; val: number}
  | {kind: 'ident'; val: string}
  | {kind: 'op'; val: string}
  | {kind: 'lparen'}
  | {kind: 'rparen'};

function tokenizeMath(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const s = expr.replace(/\s+/g, '');
  while (i < s.length) {
    const ch = s[i];
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dots = 0;
      while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) {
        if (s[i] === '.') dots += 1;
        numStr += s[i];
        i += 1;
      }
      if (dots > 1) return null;
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push({kind: 'num', val});
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let ident = '';
      while (i < s.length && ((s[i] >= 'a' && s[i] <= 'z') || (s[i] >= 'A' && s[i] <= 'Z'))) {
        ident += s[i];
        i += 1;
      }
      tokens.push({kind: 'ident', val: ident.toLowerCase()});
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({kind: 'op', val: ch});
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({kind: 'lparen'});
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({kind: 'rparen'});
      i += 1;
      continue;
    }
    return null;
  }
  return tokens;
}

/**
 * Safe recursive-descent math expression evaluator (no eval / no Function).
 * Supports x, pi, e, + - * / ^, parentheses, and sin, cos, tan, abs, sqrt, ln, log, exp.
 */
export function evaluateMathExpression(expr: string, x: number): number | null {
  const tokens = tokenizeMath(expr);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      const next = peek();
      if (next?.kind === 'op' && (next.val === '+' || next.val === '-')) {
        consume();
        const right = parseTerm();
        if (right === null) return null;
        left = next.val === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return Number.isFinite(left) ? left : null;
  };

  const canStartImplicitMul = (tok: Token | undefined): boolean => {
    if (!tok) return false;
    return tok.kind === 'ident' || tok.kind === 'lparen' || tok.kind === 'num';
  };

  const parseTerm = (): number | null => {
    let left = parseUnary();
    if (left === null) return null;
    while (true) {
      const next = peek();
      if (next?.kind === 'op' && (next.val === '*' || next.val === '/')) {
        consume();
        const right = parseUnary();
        if (right === null) return null;
        if (next.val === '/') {
          if (Math.abs(right) < 1e-12) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      } else if (canStartImplicitMul(next)) {
        const right = parseUnary();
        if (right === null) return null;
        left = left * right;
      } else {
        break;
      }
    }
    return Number.isFinite(left) ? left : null;
  };

  const parseUnary = (): number | null => {
    const next = peek();
    if (next?.kind === 'op' && (next.val === '+' || next.val === '-')) {
      consume();
      const val = parseUnary();
      if (val === null) return null;
      return next.val === '-' ? -val : val;
    }
    return parsePower();
  };

  const parsePower = (): number | null => {
    const base = parsePrimary();
    if (base === null) return null;
    const next = peek();
    if (next?.kind === 'op' && next.val === '^') {
      consume();
      const exp = parseUnary();
      if (exp === null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  };

  const parsePrimary = (): number | null => {
    const tok = consume();
    if (!tok) return null;

    if (tok.kind === 'num') {
      return tok.val;
    }

    if (tok.kind === 'lparen') {
      const inside = parseExpr();
      if (inside === null || consume()?.kind !== 'rparen') return null;
      return inside;
    }

    if (tok.kind === 'ident') {
      if (tok.val === 'x') return x;
      if (tok.val === 'pi') return Math.PI;
      if (tok.val === 'e') return Math.E;

      if (peek()?.kind === 'lparen') {
        consume();
        const arg = parseExpr();
        if (arg === null || consume()?.kind !== 'rparen') return null;
        let out: number;
        switch (tok.val) {
          case 'sin':
            out = Math.sin(arg);
            break;
          case 'cos':
            out = Math.cos(arg);
            break;
          case 'tan':
            out = Math.tan(arg);
            break;
          case 'abs':
            out = Math.abs(arg);
            break;
          case 'sqrt':
            if (arg < 0) return null;
            out = Math.sqrt(arg);
            break;
          case 'ln':
            if (arg <= 0) return null;
            out = Math.log(arg);
            break;
          case 'log':
            if (arg <= 0) return null;
            out = Math.log10(arg);
            break;
          case 'exp':
            out = Math.exp(arg);
            break;
          case 'floor':
            out = Math.floor(arg);
            break;
          case 'ceil':
            out = Math.ceil(arg);
            break;
          default:
            return null;
        }
        return Number.isFinite(out) ? out : null;
      }
      return null;
    }

    return null;
  };

  const result = parseExpr();
  if (result === null || pos < tokens.length) return null;
  return result;
}
