import React, {useEffect, useMemo, useRef, useState} from 'react';
import katex from 'katex';
import {Maximize2, X} from 'lucide-react';
import {QuestionChartSpec, QuestionMedia} from '../types/knowledge';
import {formatPersianNumber} from '../utils/importExport';
import {evaluateMathExpression, sanitizeImageSource} from '../utils/media';

interface KatexNodeProps {
  expression: string;
  displayMode?: boolean;
  className?: string;
}

const KatexNode: React.FC<KatexNodeProps> = ({
  expression,
  displayMode = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.textContent = '';
    try {
      katex.render(expression, el, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: false,
      });
    } catch {
      el.textContent = expression;
    }
  }, [expression, displayMode]);

  return (
    <span
      ref={containerRef}
      dir="ltr"
      className={`${displayMode ? 'block w-full overflow-x-auto py-1 text-center' : 'inline-block align-middle mx-0.5'} ${className}`}
    />
  );
};

interface MathRichTextProps {
  text: string;
  className?: string;
}

/**
 * Safely renders plain Persian/English text alongside optional inline $...$ LaTeX segments.
 * Uses KaTeX DOM rendering with trust: false (no raw HTML injection).
 */
export const MathRichText: React.FC<MathRichTextProps> = ({text, className}) => {
  const segments = useMemo(() => {
    if (!text || !text.includes('$')) {
      return null;
    }
    const parts: Array<{type: 'text' | 'math'; value: string; display?: boolean}> = [];
    const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push({type: 'text', value: text.slice(lastIndex, match.index)});
      }
      if (match[1] !== undefined) {
        parts.push({type: 'math', value: match[1].trim(), display: true});
      } else if (match[2] !== undefined) {
        parts.push({type: 'math', value: match[2].trim(), display: false});
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) {
      parts.push({type: 'text', value: text.slice(lastIndex)});
    }
    return parts.length > 0 ? parts : null;
  }, [text]);

  if (!segments) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.type === 'math' ? (
          <KatexNode key={idx} expression={seg.value} displayMode={Boolean(seg.display)} />
        ) : (
          <React.Fragment key={idx}>{seg.value}</React.Fragment>
        )
      )}
    </span>
  );
};

const CHART_SERIES_COLORS = [
  '#0284C7',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#0D9488',
  '#DB2777',
  '#4F46E5',
];

function formatTickNum(n: number): string {
  const rounded = Math.abs(n) < 1e-9 ? 0 : Number(n.toFixed(2));
  return new Intl.NumberFormat('fa-IR', {maximumFractionDigits: 2}).format(rounded);
}

interface QuestionChartViewProps {
  chart: QuestionChartSpec;
  compact?: boolean;
}

export const QuestionChartView: React.FC<QuestionChartViewProps> = ({chart, compact = false}) => {
  if (chart.type === 'function') {
    const expr = chart.expression || '';
    const xMin = Number.isFinite(chart.xMin) ? (chart.xMin as number) : -5;
    const xMax = Number.isFinite(chart.xMax) && (chart.xMax as number) > xMin ? (chart.xMax as number) : xMin + 10;

    const samplesCount = 160;
    const rawSamples: Array<{x: number; y: number | null}> = [];
    for (let i = 0; i <= samplesCount; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / samplesCount;
      const y = evaluateMathExpression(expr, x);
      rawSamples.push({x, y});
    }

    const validYs = rawSamples.map((s) => s.y).filter((y): y is number => y !== null);
    let yMin = validYs.length > 0 ? Math.min(...validYs) : -5;
    let yMax = validYs.length > 0 ? Math.max(...validYs) : 5;
    if (Math.abs(yMax - yMin) < 1e-6) {
      yMin -= 2;
      yMax += 2;
    } else {
      const pad = (yMax - yMin) * 0.12;
      yMin -= pad;
      yMax += pad;
    }

    const W = 540;
    const H = compact ? 220 : 280;
    const padL = 48;
    const padR = 24;
    const padT = 24;
    const padB = 36;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const toPx = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPy = (y: number) => padT + (1 - (y - yMin) / (yMax - yMin)) * plotH;

    // Split curve into continuous paths so vertical asymptotes (e.g. 1/x, tan(x)) don't connect across jumps
    const pathSegments: string[] = [];
    let currentPath = '';
    let prevY: number | null = null;
    const jumpThreshold = (yMax - yMin) * 0.65;

    for (const pt of rawSamples) {
      if (pt.y === null || pt.y < yMin - jumpThreshold || pt.y > yMax + jumpThreshold) {
        if (currentPath) {
          pathSegments.push(currentPath);
          currentPath = '';
        }
        prevY = null;
        continue;
      }
      if (prevY !== null && Math.abs(pt.y - prevY) > jumpThreshold) {
        if (currentPath) {
          pathSegments.push(currentPath);
          currentPath = '';
        }
      }
      const px = toPx(pt.x).toFixed(2);
      const py = toPy(pt.y).toFixed(2);
      currentPath += currentPath ? ` L ${px} ${py}` : `M ${px} ${py}`;
      prevY = pt.y;
    }
    if (currentPath) pathSegments.push(currentPath);

    const hasZeroX = xMin <= 0 && xMax >= 0;
    const hasZeroY = yMin <= 0 && yMax >= 0;

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {chart.title && (
            <p className="font-semibold text-[var(--text-primary)]">{chart.title}</p>
          )}
          <span
            dir="ltr"
            className="font-mono text-xs px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--accent-ink)]"
          >
            f(x) = {expr}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto max-h-[300px] select-none"
          role="img"
          aria-label={chart.title || `نمودار تابع ${expr}`}
        >
          {/* Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
            const gx = padL + t * plotW;
            const gy = padT + t * plotH;
            const xVal = xMin + t * (xMax - xMin);
            const yVal = yMax - t * (yMax - yMin);
            return (
              <g key={idx}>
                <line
                  x1={gx}
                  y1={padT}
                  x2={gx}
                  y2={H - padB}
                  stroke="var(--border-hairline)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={padL}
                  y1={gy}
                  x2={W - padR}
                  y2={gy}
                  stroke="var(--border-hairline)"
                  strokeDasharray="3 3"
                />
                <text
                  x={gx}
                  y={H - padB + 15}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--text-muted)"
                >
                  {formatTickNum(xVal)}
                </text>
                <text
                  x={padL - 8}
                  y={gy + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--text-muted)"
                >
                  {formatTickNum(yVal)}
                </text>
              </g>
            );
          })}

          {/* Primary X and Y coordinate axes */}
          {hasZeroY && (
            <line
              x1={padL}
              y1={toPy(0)}
              x2={W - padR}
              y2={toPy(0)}
              stroke="var(--text-secondary)"
              strokeWidth="1.4"
            />
          )}
          {hasZeroX && (
            <line
              x1={toPx(0)}
              y1={padT}
              x2={toPx(0)}
              y2={H - padB}
              stroke="var(--text-secondary)"
              strokeWidth="1.4"
            />
          )}

          {/* Plot Border */}
          <rect
            x={padL}
            y={padT}
            width={plotW}
            height={plotH}
            fill="none"
            stroke="var(--border-hairline)"
          />

          {/* Function Curve */}
          {pathSegments.map((d, idx) => (
            <path
              key={idx}
              d={d}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Axis Labels */}
          {chart.xLabel && (
            <text
              x={padL + plotW / 2}
              y={H - 4}
              textAnchor="middle"
              fontSize="11"
              fill="var(--text-secondary)"
            >
              {chart.xLabel}
            </text>
          )}
          {chart.yLabel && (
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="11"
              fill="var(--text-secondary)"
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
            >
              {chart.yLabel}
            </text>
          )}
        </svg>
      </div>
    );
  }

  const points = chart.points ?? [];
  if (points.length === 0) return null;

  if (chart.type === 'pie') {
    const positivePoints = points.map((p) => ({
      label: p.label,
      value: Math.max(0, p.value),
    }));
    const total = positivePoints.reduce((sum, p) => sum + p.value, 0) || 1;
    const cx = 110;
    const cy = 110;
    const r = 82;
    let currentAngle = -Math.PI / 2;

    const slices = positivePoints.map((pt, idx) => {
      const fraction = pt.value / total;
      const angle = fraction * Math.PI * 2;
      const startAngle = currentAngle;
      const endAngle = currentAngle + angle;
      currentAngle = endAngle;

      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const largeArc = angle > Math.PI ? 1 : 0;

      const pathData =
        fraction >= 0.9999
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
          : `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;

      return {
        ...pt,
        percent: Math.round(fraction * 100),
        color: CHART_SERIES_COLORS[idx % CHART_SERIES_COLORS.length],
        pathData,
      };
    });

    return (
      <div className="space-y-3">
        {chart.title && (
          <p className="text-xs font-semibold text-[var(--text-primary)]">{chart.title}</p>
        )}
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <svg
            viewBox="0 0 220 220"
            className="w-44 h-44 shrink-0"
            role="img"
            aria-label={chart.title || 'نمودار دایره‌ای'}
          >
            {slices.map((slice, idx) => (
              <path
                key={idx}
                d={slice.pathData}
                fill={slice.color}
                stroke="var(--bg-surface)"
                strokeWidth="2"
              />
            ))}
            <circle cx={cx} cy={cy} r={34} fill="var(--bg-input)" />
          </svg>

          <ul className="flex-1 w-full space-y-2 text-xs">
            {slices.map((slice, idx) => (
              <li key={idx} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{backgroundColor: slice.color}}
                    aria-hidden="true"
                  />
                  <span className="text-[var(--text-primary)] truncate">{slice.label}</span>
                </span>
                <span className="tabular-nums text-[var(--text-secondary)] shrink-0">
                  {formatTickNum(slice.value)} ({formatPersianNumber(slice.percent)}٪)
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  // Bar or Line chart
  const values = points.map((p) => p.value);
  const rawMax = Math.max(0, ...values);
  const rawMin = Math.min(0, ...values);
  const span = rawMax - rawMin || 10;
  const maxVal = rawMax + span * 0.14;
  const minVal = rawMin < 0 ? rawMin - span * 0.1 : 0;
  const range = maxVal - minVal || 1;

  const W = 560;
  const H = compact ? 220 : 270;
  const padL = 48;
  const padR = 24;
  const padT = 26;
  const padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toY = (v: number) => padT + (1 - (v - minVal) / range) * plotH;
  const zeroY = toY(0);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {chart.title && (
          <p className="font-semibold text-[var(--text-primary)]">{chart.title}</p>
        )}
        {(chart.xLabel || chart.yLabel) && (
          <span className="text-[11px] text-[var(--text-muted)]">
            {[chart.yLabel, chart.xLabel].filter(Boolean).join(' / ')}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto max-h-[290px] select-none"
        role="img"
        aria-label={chart.title || 'نمودار داده‌ای'}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const gy = padT + t * plotH;
          const tickVal = maxVal - t * range;
          return (
            <g key={idx}>
              <line
                x1={padL}
                y1={gy}
                x2={W - padR}
                y2={gy}
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={gy + 3}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
              >
                {formatTickNum(tickVal)}
              </text>
            </g>
          );
        })}

        <line
          x1={padL}
          y1={zeroY}
          x2={W - padR}
          y2={zeroY}
          stroke="var(--text-secondary)"
          strokeWidth="1.2"
        />

        {chart.type === 'bar' &&
          points.map((pt, idx) => {
            const slotW = plotW / points.length;
            const barW = Math.min(48, Math.max(14, slotW * 0.56));
            const bx = padL + idx * slotW + (slotW - barW) / 2;
            const py = toY(pt.value);
            const barTop = Math.min(py, zeroY);
            const barH = Math.max(2, Math.abs(zeroY - py));
            const color = CHART_SERIES_COLORS[idx % CHART_SERIES_COLORS.length];

            return (
              <g key={idx}>
                <rect
                  x={bx}
                  y={barTop}
                  width={barW}
                  height={barH}
                  rx={4}
                  fill={color}
                  opacity={0.9}
                />
                <text
                  x={bx + barW / 2}
                  y={pt.value >= 0 ? barTop - 6 : barTop + barH + 12}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight="600"
                  fill="var(--text-primary)"
                >
                  {formatTickNum(pt.value)}
                </text>
                <text
                  x={bx + barW / 2}
                  y={H - padB + 18}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="var(--text-secondary)"
                >
                  {pt.label.length > 14 ? `${pt.label.slice(0, 13)}…` : pt.label}
                </text>
              </g>
            );
          })}

        {chart.type === 'line' &&
          (() => {
            const step = points.length > 1 ? plotW / (points.length - 1) : 0;
            const coords = points.map((pt, idx) => ({
              x: points.length === 1 ? padL + plotW / 2 : padL + idx * step,
              y: toY(pt.value),
              pt,
            }));
            const linePath = coords
              .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
              .join(' ');

            return (
              <g>
                <path
                  d={linePath}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {coords.map((c, idx) => (
                  <g key={idx}>
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={4.5}
                      fill="var(--bg-surface)"
                      stroke="var(--accent)"
                      strokeWidth="2.4"
                    />
                    <text
                      x={c.x}
                      y={c.y - 9}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="600"
                      fill="var(--text-primary)"
                    >
                      {formatTickNum(c.pt.value)}
                    </text>
                    <text
                      x={c.x}
                      y={H - padB + 18}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="var(--text-secondary)"
                    >
                      {c.pt.label.length > 14 ? `${c.pt.label.slice(0, 13)}…` : c.pt.label}
                    </text>
                  </g>
                ))}
              </g>
            );
          })()}

        {chart.xLabel && (
          <text
            x={padL + plotW / 2}
            y={H - 5}
            textAnchor="middle"
            fontSize="11"
            fill="var(--text-muted)"
          >
            {chart.xLabel}
          </text>
        )}
      </svg>
    </div>
  );
};

interface QuestionVisualsProps {
  media?: QuestionMedia;
  compact?: boolean;
}

export const QuestionVisuals: React.FC<QuestionVisualsProps> = ({media, compact = false}) => {
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  useEffect(() => {
    if (!zoomedImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setZoomedImage(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedImage]);

  if (!media) return null;

  const safeImage = sanitizeImageSource(media.imageUrl);
  const hasFormula = Boolean(media.formulaLatex && media.formulaLatex.trim());
  const hasImage = Boolean(safeImage);
  const hasChart = Boolean(media.chart);

  if (!hasFormula && !hasImage && !hasChart) return null;

  const hasBothDiagramAndImage = hasImage && hasChart;

  return (
    <div className="mt-5 space-y-4">
      {hasFormula && media.formulaLatex && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-3.5">
          <p className="text-[11px] font-medium text-[var(--text-muted)] mb-1">
            فرمول و رابطه علمی
          </p>
          <KatexNode
            expression={media.formulaLatex}
            displayMode={true}
            className="text-base sm:text-lg text-[var(--text-primary)]"
          />
        </div>
      )}

      {(hasImage || hasChart) && (
        <div
          className={`grid grid-cols-1 ${
            hasBothDiagramAndImage ? 'lg:grid-cols-2' : ''
          } gap-4`}
        >
          {hasImage && safeImage && (
            <figure className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3.5 flex flex-col items-center justify-center gap-2.5">
              <div className="relative group w-full flex justify-center">
                <img
                  src={safeImage}
                  alt={media.imageCaption || 'شکل مرتبط با سوال'}
                  onClick={() => setZoomedImage(safeImage)}
                  className={`w-auto rounded-lg object-contain cursor-zoom-in ${
                    compact ? 'max-h-44' : 'max-h-72 sm:max-h-80'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setZoomedImage(safeImage)}
                  className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-[11px] text-white opacity-90 hover:opacity-100 cursor-pointer"
                  aria-label="بزرگ‌نمایی شکل"
                >
                  <Maximize2 className="w-3 h-3" aria-hidden="true" />
                  <span>بزرگ‌نمایی</span>
                </button>
              </div>
              {media.imageCaption && (
                <figcaption className="text-xs text-[var(--text-secondary)] text-center">
                  {media.imageCaption}
                </figcaption>
              )}
            </figure>
          )}

          {hasChart && media.chart && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4">
              <QuestionChartView chart={media.chart} compact={compact} />
            </div>
          )}
        </div>
      )}

      {zoomedImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
          aria-label="نمایش بزرگ شکل سوال"
          onClick={() => setZoomedImage(null)}
        >
          <button
            type="button"
            onClick={() => setZoomedImage(null)}
            className="fixed top-[calc(1rem+env(safe-area-inset-top,0px))] left-4 w-11 h-11 flex items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
            aria-label="بستن بزرگ‌نمایی"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={zoomedImage}
            alt={media?.imageCaption || 'شکل سوال'}
            className="max-h-[86dvh] max-w-[94vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
