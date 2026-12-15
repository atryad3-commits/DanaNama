import {
  DifficultyLevel,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionOrigin,
} from '../types/knowledge';
import {normalizeDifficultyLevel} from './difficulty';
import {sanitizeQuestionMedia} from './media';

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
    'shownCount',
    'answerCount',
  ];

  const rows = questions.map((q) => [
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
    String(q.shownCount),
    String(q.answerHistory.length),
  ]);

  // UTF-8 BOM for clean Persian rendering in Windows Excel
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseImportedQuestionsText(raw: string, fileName: string): {
  isBackupPayload: boolean;
  backupPayload?: KnowledgeBackupPayload;
  questions: NewQuestionInput[];
} {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('فایل انتخاب‌شده خالی است.');
  }

  if (fileName.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'schemaVersion' in parsed &&
      'questions' in parsed
    ) {
      const backup = parsed as KnowledgeBackupPayload;
      return {
        isBackupPayload: true,
        backupPayload: backup,
        questions: [],
      };
    }

    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && 'questions' in parsed && Array.isArray((parsed as {questions: unknown[]}).questions)
        ? (parsed as {questions: unknown[]}).questions
        : null;

    if (!list) {
      throw new Error('فرمت فایل JSON قابل شناسایی نیست.');
    }

    const mapped: NewQuestionInput[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const qText = String(obj.questionText || obj.question || '').trim();
      const opts = Array.isArray(obj.options)
        ? obj.options.map((x) => String(x).trim())
        : [obj.option1, obj.option2, obj.option3, obj.option4]
            .filter((x) => x !== undefined)
            .map((x) => String(x).trim());
      if (!qText || opts.length !== 4) continue;

      let cIdx = Number(obj.correctIndex ?? obj.answerIndex ?? 0);
      if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx > 3) cIdx = 0;

      const catCandidate = String(obj.category || '');
      const category = Object.values(QuestionCategory).includes(catCandidate as QuestionCategory)
        ? (catCandidate as QuestionCategory)
        : QuestionCategory.ScienceTech;

      const difficulty = normalizeDifficultyLevel(obj.difficulty, DifficultyLevel.Level5);

      mapped.push({
        category,
        questionText: qText,
        options: opts as [string, string, string, string],
        correctIndex: cIdx,
        explanation: String(obj.explanation || 'از طریق ورود فایل اضافه شده است.'),
        sourceName: String(obj.sourceName || obj.source || 'فایل واردشده'),
        sourceUrl:
          typeof obj.sourceUrl === 'string' ? sanitizeHttpUrl(obj.sourceUrl) : undefined,
        difficulty,
        media: sanitizeQuestionMedia(
          obj.media ?? {
            formulaLatex: obj.formulaLatex,
            imageUrl: obj.imageUrl,
            imageCaption: obj.imageCaption,
            chart: obj.chart,
          }
        ),
        origin: QuestionOrigin.Import,
      });
    }

    if (mapped.length === 0) {
      throw new Error('هیچ سوال معتبری در فایل JSON یافت نشد.');
    }

    return {isBackupPayload: false, questions: mapped};
  }

  // CSV parsing
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('فایل CSV باید شامل ردیف سرستون و حداقل یک سوال باشد.');
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const mapped: NewQuestionInput[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const getCol = (names: string[], fallbackIdx: number) => {
      for (const n of names) {
        const idx = headers.indexOf(n.toLowerCase());
        if (idx !== -1 && cols[idx] !== undefined) return cols[idx];
      }
      return cols[fallbackIdx] ?? '';
    };

    const qText = getCol(['questiontext', 'question', 'سوال'], 1).trim();
    const o1 = getCol(['option1', 'a', 'گزینه۱'], 2).trim();
    const o2 = getCol(['option2', 'b', 'گزینه۲'], 3).trim();
    const o3 = getCol(['option3', 'c', 'گزینه۳'], 4).trim();
    const o4 = getCol(['option4', 'd', 'گزینه۴'], 5).trim();

    if (!qText || !o1 || !o2 || !o3 || !o4) continue;

    const rawCorrect = Number(getCol(['correctindex', 'correct', 'پاسخ'], 6));
    let correctIndex = 0;
    if (rawCorrect >= 1 && rawCorrect <= 4) {
      correctIndex = Math.trunc(rawCorrect) - 1;
    } else if (rawCorrect >= 0 && rawCorrect <= 3) {
      correctIndex = Math.trunc(rawCorrect);
    }

    const catRaw = getCol(['category', 'دسته'], 0).trim();
    const category = Object.values(QuestionCategory).includes(catRaw as QuestionCategory)
      ? (catRaw as QuestionCategory)
      : QuestionCategory.ScienceTech;

    const diffRaw = getCol(['difficulty', 'سطح'], 10).trim();
    const difficulty = normalizeDifficultyLevel(diffRaw, DifficultyLevel.Level5);

    mapped.push({
      category,
      questionText: qText,
      options: [o1, o2, o3, o4],
      correctIndex,
      explanation: getCol(['explanation', 'توضیح'], 7).trim() || 'از فایل CSV وارد شده است.',
      sourceName: getCol(['sourcename', 'source', 'منبع'], 8).trim() || 'فایل CSV کاربر',
      sourceUrl: sanitizeHttpUrl(getCol(['sourceurl', 'url'], 9)),
      difficulty,
      origin: QuestionOrigin.Import,
    });
  }

  if (mapped.length === 0) {
    throw new Error('هیچ سوال معتبری در فایل CSV یافت نشد.');
  }

  return {isBackupPayload: false, questions: mapped};
}
