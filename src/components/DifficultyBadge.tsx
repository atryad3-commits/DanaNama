import React from 'react';
import {getDifficultyMeta} from '../utils/difficulty';
import {formatPersianNumber} from '../utils/importExport';

interface DifficultyBadgeProps {
  difficulty: unknown;
  showPoints?: boolean;
  showTierTitle?: boolean;
  showMeter?: boolean;
  compact?: boolean;
}

export const DifficultyBadge: React.FC<DifficultyBadgeProps> = ({
  difficulty,
  showPoints = false,
  showTierTitle = true,
  showMeter = false,
  compact = false,
}) => {
  const meta = getDifficultyMeta(difficulty);

  return (
    <span
      data-difficulty-level={meta.level}
      className={`diff-badge inline-flex items-center gap-1.5 rounded-md border font-semibold whitespace-nowrap tabular-nums ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
      title={`${meta.shortLabel} (${meta.tierTitle}) — امتیاز پایه: ${formatPersianNumber(meta.basePoints)}`}
    >
      <span className="diff-dot h-2 w-2 rounded-full shrink-0" aria-hidden="true" />
      <span>{meta.shortLabel}</span>
      {showTierTitle && <span className="opacity-85 font-medium">({meta.tierTitle})</span>}
      {showMeter && (
        <span className="hidden sm:inline-flex items-center gap-0.5 mx-0.5" aria-hidden="true">
          {Array.from({length: 10}, (_, idx) => (
            <span
              key={idx}
              className={`h-2 w-1 rounded-[1px] ${
                idx < meta.level ? 'diff-bar' : 'bg-[var(--border-hairline)]'
              }`}
            />
          ))}
        </span>
      )}
      {showPoints && (
        <span className="opacity-90 font-bold mr-0.5">
          · {formatPersianNumber(meta.basePoints)} امتیاز
        </span>
      )}
    </span>
  );
};
