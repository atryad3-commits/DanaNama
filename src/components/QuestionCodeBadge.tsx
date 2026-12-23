import React, {useState} from 'react';
import {Check, Copy, Link2} from 'lucide-react';
import {buildQuestionShareHash} from '../utils/questionCode';

interface QuestionCodeBadgeProps {
  code: string;
  compact?: boolean;
  showCopyLink?: boolean;
  interactive?: boolean;
  className?: string;
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const QuestionCodeBadge: React.FC<QuestionCodeBadgeProps> = ({
  code,
  compact = false,
  showCopyLink = false,
  interactive = true,
  className = '',
}) => {
  const [copiedMode, setCopiedMode] = useState<'code' | 'link' | null>(null);

  if (!code) return null;

  const handleCopyCode = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const ok = await copyTextWithFallback(code);
    if (ok) {
      setCopiedMode('code');
      window.setTimeout(() => setCopiedMode((prev) => (prev === 'code' ? null : prev)), 1600);
    }
  };

  const handleCopyLink = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const base = window.location.href.split('#')[0];
    const url = `${base}${buildQuestionShareHash(code)}`;
    const ok = await copyTextWithFallback(url);
    if (ok) {
      setCopiedMode('link');
      window.setTimeout(() => setCopiedMode((prev) => (prev === 'link' ? null : prev)), 1600);
    }
  };

  if (!interactive) {
    return (
      <span
        dir="ltr"
        className={`inline-flex items-center font-mono tabular-nums rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)] ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
        } ${className}`}
      >
        {code}
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <button
        type="button"
        onClick={(e) => void handleCopyCode(e)}
        title={`کپی کد اختصاصی ${code}`}
        aria-label={`کپی کد اختصاصی ${code}`}
        className={`inline-flex items-center gap-1 font-mono tabular-nums rounded border transition-colors cursor-pointer ${
          copiedMode === 'code'
            ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-ink)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-ink)]/60 hover:text-[var(--accent-ink)]'
        } ${compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}
      >
        <span dir="ltr">{code}</span>
        {copiedMode === 'code' ? (
          <Check className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} aria-hidden="true" />
        ) : (
          <Copy className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} opacity-65`} aria-hidden="true" />
        )}
      </button>

      {showCopyLink && (
        <button
          type="button"
          onClick={(e) => void handleCopyLink(e)}
          title={`کپی لینک مستقیم سوال ${code}`}
          aria-label={`کپی لینک مستقیم سوال ${code}`}
          className={`inline-flex items-center gap-1 rounded border transition-colors cursor-pointer ${
            copiedMode === 'link'
              ? 'border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--accent-ink)] hover:border-[var(--accent-ink)]/60'
          } ${compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}
        >
          {copiedMode === 'link' ? (
            <>
              <Check className="w-3 h-3" aria-hidden="true" />
              <span>لینک کپی شد</span>
            </>
          ) : (
            <>
              <Link2 className="w-3 h-3" aria-hidden="true" />
              <span>کپی لینک</span>
            </>
          )}
        </button>
      )}
    </span>
  );
};
