/**
 * Shared pure-TypeScript utilities for human-readable sequential question codes (DN-0001+),
 * flexible Persian/ASCII lookup, direct link hash parsing, and deterministic backup checksums.
 */

import {toAsciiDigits} from './deduplication';

export const QUESTION_CODE_PREFIX = 'DN';

export function formatQuestionCode(sequenceNumber: number): string {
  const safe =
    Number.isFinite(sequenceNumber) && sequenceNumber >= 1
      ? Math.trunc(sequenceNumber)
      : 1;
  return `${QUESTION_CODE_PREFIX}-${String(safe).padStart(4, '0')}`;
}

export function parseQuestionCodeNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 9_999_999) {
    return raw;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = toAsciiDigits(raw)
    .trim()
    .toUpperCase()
    .replace(/^#/, '')
    .replace(/^Q=/, '')
    .trim();
  if (!cleaned) return null;

  const match = cleaned.match(/^(?:DN[\s_-]*)?(\d{1,7})$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > 9_999_999) return null;
  return num;
}

export function normalizeQuestionCode(raw: unknown): string | null {
  const num = parseQuestionCodeNumber(raw);
  return num === null ? null : formatQuestionCode(num);
}

export function computeNextSequenceNumber(
  existingCodes: readonly (string | undefined | null)[],
  currentCounter?: number
): number {
  let maxNum =
    typeof currentCounter === 'number' && Number.isFinite(currentCounter) && currentCounter >= 1
      ? Math.trunc(currentCounter) - 1
      : 0;

  for (const code of existingCodes) {
    const num = parseQuestionCodeNumber(code);
    if (num !== null && num > maxNum) {
      maxNum = num;
    }
  }
  return maxNum + 1;
}

export interface CodeSearchableQuestion {
  id?: string;
  code?: string;
  legacyCodes?: readonly string[];
}

export function isExactQuestionCodeMatch(
  question: CodeSearchableQuestion,
  rawQuery: string
): boolean {
  const target = normalizeQuestionCode(rawQuery);
  if (!target) return false;
  if (normalizeQuestionCode(question.code) === target) return true;
  if (question.legacyCodes && question.legacyCodes.some((c) => normalizeQuestionCode(c) === target)) {
    return true;
  }
  return false;
}

export function matchesQuestionCode(
  question: CodeSearchableQuestion,
  rawQuery: string
): boolean {
  const trimmed = toAsciiDigits(rawQuery).trim().toUpperCase().replace(/^#/, '');
  if (!trimmed) return false;
  if (isExactQuestionCodeMatch(question, trimmed)) return true;

  const compactQuery = trimmed.replace(/[\s_-]+/g, '');
  if (!compactQuery) return false;

  const candidates = [question.code, ...(question.legacyCodes ?? [])].filter(
    (c): c is string => Boolean(c)
  );
  for (const c of candidates) {
    const upper = c.toUpperCase();
    const compactCode = upper.replace(/[\s_-]+/g, '');
    if (upper.includes(trimmed) || compactCode.includes(compactQuery)) {
      return true;
    }
  }
  return false;
}

export function findQuestionByCode<T extends CodeSearchableQuestion>(
  questions: readonly T[],
  rawQuery: string
): T | null {
  const exact = questions.find((q) => isExactQuestionCodeMatch(q, rawQuery));
  if (exact) return exact;
  return null;
}

export function buildQuestionShareHash(code: string): string {
  const normalized = normalizeQuestionCode(code) ?? code.trim().toUpperCase();
  return `#q=${encodeURIComponent(normalized)}`;
}

export function parseQuestionCodeFromHash(hash: string): string | null {
  if (!hash) return null;
  const cleaned = hash.replace(/^#/, '').trim();
  if (!cleaned) return null;

  const match = cleaned.match(/(?:^|&)q=([^&]+)/i);
  if (match) {
    try {
      return normalizeQuestionCode(decodeURIComponent(match[1]));
    } catch {
      return normalizeQuestionCode(match[1]);
    }
  }
  return normalizeQuestionCode(cleaned);
}

/**
 * Computes a deterministic dual-32-bit FNV-1a checksum over backup records
 * to detect truncated, corrupted, or altered JSON backup files cleanly.
 */
export function computeBackupChecksum(
  questions: readonly {
    id?: string;
    code?: string;
    hash?: string;
    questionText?: string;
    shownCount?: number;
    answerHistory?: readonly unknown[];
    deletedAt?: string | null;
  }[],
  schemaVersion: number
): string {
  const canonicalRows = questions
    .map((q) =>
      [
        q.code ?? '',
        q.id ?? '',
        q.hash ?? q.questionText ?? '',
        q.shownCount ?? 0,
        q.answerHistory?.length ?? 0,
        q.deletedAt ? '1' : '0',
      ].join('|')
    )
    .sort()
    .join('\n');

  const input = `v${schemaVersion}:${questions.length}:${canonicalRows}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
