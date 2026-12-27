import {KnowledgeQuestion, OptionBreakdownItem} from '../types/knowledge';
import {resolveApiUrl} from './apiBase';

export interface HintApiResponse {
  mode: 'hint';
  hint: string;
}

export interface DeepBreakdownApiResponse {
  mode: 'deep-breakdown';
  deepNote: string;
  memoryTip: string;
  optionReasons: OptionBreakdownItem[];
}

export async function fetchQuestionHint(question: KnowledgeQuestion): Promise<string> {
  const res = await fetch(resolveApiUrl('/api/questions/analyze'), {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      mode: 'hint',
      questionText: question.questionText,
      options: question.options,
      correctIndex: question.correctIndex,
      explanation: question.explanation,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {hint?: string; error?: string};
  if (!res.ok) {
    throw new Error(data.error || `دریافت تلمیح ناموفق بود (${res.status})`);
  }
  const hint = typeof data.hint === 'string' ? data.hint.trim() : '';
  if (!hint) {
    throw new Error('پاسخ معتبری برای تلمیح دریافت نشد.');
  }
  return hint;
}

export async function fetchQuestionDeepBreakdown(
  question: KnowledgeQuestion
): Promise<{deepNote: string; memoryTip: string; optionReasons: OptionBreakdownItem[]}> {
  const res = await fetch(resolveApiUrl('/api/questions/analyze'), {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      mode: 'deep-breakdown',
      questionText: question.questionText,
      options: question.options,
      correctIndex: question.correctIndex,
      explanation: question.explanation,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeepBreakdownApiResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `دریافت تحلیل عمیق ناموفق بود (${res.status})`);
  }
  const optionReasons = Array.isArray(data.optionReasons)
    ? data.optionReasons
        .filter(
          (item): item is OptionBreakdownItem =>
            Boolean(item) &&
            typeof item.index === 'number' &&
            Number.isInteger(item.index) &&
            item.index >= 0 &&
            item.index <= 3 &&
            typeof item.reason === 'string' &&
            item.reason.trim().length > 0
        )
        .map((item) => ({index: item.index, reason: item.reason.trim()}))
    : [];

  return {
    deepNote: (typeof data.deepNote === 'string' && data.deepNote.trim()) || question.explanation,
    memoryTip: typeof data.memoryTip === 'string' ? data.memoryTip.trim() : '',
    optionReasons,
  };
}
