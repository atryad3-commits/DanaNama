import React, {useState} from 'react';
import {
  BarChart3,
  Image as ImageIcon,
  Plus,
  Sigma,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  QuestionChartPoint,
  QuestionChartType,
  QuestionMedia,
} from '../types/knowledge';
import {compressImageFileToDataUrl, sanitizeImageSource} from '../utils/media';
import {QuestionVisuals} from './QuestionVisuals';

interface QuestionMediaEditorProps {
  value: QuestionMedia | undefined;
  onChange: (next: QuestionMedia | undefined) => void;
}

const FORMULA_SNIPPETS: Array<{label: string; latex: string}> = [
  {label: 'کسر', latex: '\\frac{a}{b}'},
  {label: 'توان', latex: 'x^{2}'},
  {label: 'جذر', latex: '\\sqrt{x}'},
  {label: 'انتگرال', latex: '\\int_{a}^{b} f(x)\\,dx'},
  {label: 'مجموع', latex: '\\sum_{i=1}^{n} x_i'},
  {label: 'واکنش شیمی', latex: '2\\text{H}_2 + \\text{O}_2 \\rightarrow 2\\text{H}_2\\text{O}'},
  {label: 'پی و دلتا', latex: '\\Delta = b^2 - 4ac'},
];

const SAMPLE_FUNCTIONS: Array<{label: string; expr: string; min: number; max: number}> = [
  {label: 'سهمی', expr: 'x^2 - 4', min: -4, max: 4},
  {label: 'سینوسی', expr: 'sin(x)', min: -6, max: 6},
  {label: 'خطی', expr: '2*x + 1', min: -5, max: 5},
  {label: 'قدرمطلق', expr: 'abs(x) - 2', min: -5, max: 5},
];

export const QuestionMediaEditor: React.FC<QuestionMediaEditorProps> = ({
  value,
  onChange,
}) => {
  const [activeSection, setActiveSection] = useState<'formula' | 'image' | 'chart'>('formula');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);

  const media = value ?? {};
  const chart = media.chart;

  const updateMedia = (patch: Partial<QuestionMedia>) => {
    const merged: QuestionMedia = {
      ...media,
      ...patch,
    };
    const hasFormula = Boolean(merged.formulaLatex?.trim());
    const hasImage = Boolean(merged.imageUrl?.trim());
    const hasChart = Boolean(merged.chart);
    if (!hasFormula && !hasImage && !hasChart) {
      onChange(undefined);
    } else {
      onChange(merged);
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setIsCompressing(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      updateMedia({imageUrl: dataUrl});
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'خطا در بارگذاری تصویر.');
    } finally {
      setIsCompressing(false);
      e.target.value = '';
    }
  };

  const setChartType = (nextType: 'none' | QuestionChartType) => {
    if (nextType === 'none') {
      updateMedia({chart: undefined});
      return;
    }
    if (nextType === 'function') {
      updateMedia({
        chart: {
          type: 'function',
          title: chart?.title || 'نمودار تابع',
          xLabel: chart?.xLabel || 'x',
          yLabel: chart?.yLabel || 'f(x)',
          expression: chart?.expression || 'x^2 - 4',
          xMin: chart?.xMin ?? -4,
          xMax: chart?.xMax ?? 4,
        },
      });
      return;
    }
    const existingPoints =
      chart?.points && chart.points.length >= 2
        ? chart.points
        : [
            {label: 'مورد ۱', value: 40},
            {label: 'مورد ۲', value: 75},
            {label: 'مورد ۳', value: 55},
          ];
    updateMedia({
      chart: {
        type: nextType,
        title: chart?.title || 'نمودار مقایسه داده‌ها',
        xLabel: chart?.xLabel || '',
        yLabel: chart?.yLabel || '',
        points: existingPoints,
      },
    });
  };

  const updateChartPoint = (idx: number, patch: Partial<QuestionChartPoint>) => {
    if (!chart || !chart.points) return;
    const nextPoints = chart.points.map((pt, i) => (i === idx ? {...pt, ...patch} : pt));
    updateMedia({chart: {...chart, points: nextPoints}});
  };

  const addChartPoint = () => {
    if (!chart) return;
    const current = chart.points ?? [];
    if (current.length >= 20) return;
    updateMedia({
      chart: {
        ...chart,
        points: [...current, {label: `دسته ${current.length + 1}`, value: 50}],
      },
    });
  };

  const removeChartPoint = (idx: number) => {
    if (!chart?.points || chart.points.length <= 2) return;
    updateMedia({
      chart: {
        ...chart,
        points: chart.points.filter((_, i) => i !== idx),
      },
    });
  };

  const hasAnyVisual = Boolean(
    media.formulaLatex?.trim() || sanitizeImageSource(media.imageUrl) || media.chart
  );

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[var(--text-primary)]">
            پیوست علمی و بصری سوال (اختیاری: فرمول، شکل یا نمودار)
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            همچنین می‌توانید درون متن سوال یا گزینه‌ها از نشانگر <span dir="ltr" className="font-mono">$...$</span> برای فرمول خطی استفاده کنید.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => setActiveSection('formula')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeSection === 'formula'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sigma className="w-3.5 h-3.5" aria-hidden="true" />
            <span>فرمول {media.formulaLatex?.trim() ? '•' : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('image')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeSection === 'image'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>شکل / تصویر {media.imageUrl?.trim() ? '•' : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('chart')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeSection === 'chart'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>نمودار {media.chart ? '•' : ''}</span>
          </button>
        </div>
      </div>

      {activeSection === 'formula' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {FORMULA_SNIPPETS.map((snip) => (
              <button
                key={snip.label}
                type="button"
                onClick={() => {
                  const current = media.formulaLatex?.trim();
                  updateMedia({
                    formulaLatex: current ? `${current} ${snip.latex}` : snip.latex,
                  });
                }}
                className="px-2 py-1 text-[11px] font-medium rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-ink)] hover:border-[var(--accent-ink)]/40 cursor-pointer"
              >
                + {snip.label}
              </button>
            ))}
            {media.formulaLatex && (
              <button
                type="button"
                onClick={() => updateMedia({formulaLatex: undefined})}
                className="px-2 py-1 text-[11px] text-[var(--danger-ink)] hover:underline cursor-pointer mr-auto"
              >
                پاک کردن فرمول
              </button>
            )}
          </div>

          <textarea
            rows={2}
            dir="ltr"
            value={media.formulaLatex ?? ''}
            onChange={(e) => updateMedia({formulaLatex: e.target.value})}
            placeholder="مثال LaTeX: \int_0^1 x^2\,dx = \frac{1}{3}  یا  E = mc^2"
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-xs text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
      )}

      {activeSection === 'image' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-xs font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isCompressing ? 'در حال بهینه‌سازی...' : 'بارگذاری شکل / تصویر از دستگاه'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImageFileChange}
                className="sr-only"
              />
            </label>

            {media.imageUrl && (
              <button
                type="button"
                onClick={() => updateMedia({imageUrl: undefined, imageCaption: undefined})}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--danger-border)] text-xs text-[var(--danger-ink)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>حذف شکل</span>
              </button>
            )}
          </div>

          {uploadError && (
            <p className="text-xs text-[var(--danger-ink)]">{uploadError}</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                یا نشانی اینترنتی تصویر (اختیاری)
              </label>
              <input
                type="url"
                dir="ltr"
                value={media.imageUrl?.startsWith('data:') ? '' : media.imageUrl ?? ''}
                onChange={(e) => updateMedia({imageUrl: e.target.value})}
                placeholder={
                  media.imageUrl?.startsWith('data:')
                    ? 'تصویر فشرده‌شده محلی بارگذاری شده است'
                    : 'https://example.com/diagram.png'
                }
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-left text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                عنوان یا توضیح زیر شکل (اختیاری)
              </label>
              <input
                type="text"
                value={media.imageCaption ?? ''}
                onChange={(e) => updateMedia({imageCaption: e.target.value})}
                placeholder="مثلاً: مدار الکتریکی سری و موازی"
                className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>
        </div>
      )}

      {activeSection === 'chart' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {id: 'none', label: 'بدون نمودار'},
                {id: 'bar', label: 'نمودار ستونی'},
                {id: 'line', label: 'نمودار خطی'},
                {id: 'pie', label: 'نمودار دایره‌ای'},
                {id: 'function', label: 'نمودار تابع ریاضی'},
              ] as const
            ).map((opt) => {
              const isSelected = (chart?.type ?? 'none') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChartType(opt.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {chart && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={chart.title ?? ''}
                  onChange={(e) => updateMedia({chart: {...chart, title: e.target.value}})}
                  placeholder="عنوان نمودار"
                  className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={chart.xLabel ?? ''}
                  onChange={(e) => updateMedia({chart: {...chart, xLabel: e.target.value}})}
                  placeholder="برچسب محور افقی (اختیاری)"
                  className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={chart.yLabel ?? ''}
                  onChange={(e) => updateMedia({chart: {...chart, yLabel: e.target.value}})}
                  placeholder="برچسب محور عمودی (اختیاری)"
                  className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
                />
              </div>

              {chart.type === 'function' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SAMPLE_FUNCTIONS.map((fn) => (
                      <button
                        key={fn.label}
                        type="button"
                        onClick={() =>
                          updateMedia({
                            chart: {
                              ...chart,
                              expression: fn.expr,
                              xMin: fn.min,
                              xMax: fn.max,
                            },
                          })
                        }
                        className="px-2 py-1 text-[11px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-ink)] cursor-pointer"
                      >
                        {fn.label}: <span dir="ltr" className="font-mono">{fn.expr}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        ضابطه تابع بر حسب x
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={chart.expression ?? ''}
                        onChange={(e) =>
                          updateMedia({chart: {...chart, expression: e.target.value}})
                        }
                        placeholder="x^2 - 4"
                        className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-left text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        شروع x
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        dir="ltr"
                        value={chart.xMin ?? -5}
                        onChange={(e) =>
                          updateMedia({
                            chart: {...chart, xMin: Number(e.target.value)},
                          })
                        }
                        className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-left text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        پایان x
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        dir="ltr"
                        value={chart.xMax ?? 5}
                        onChange={(e) =>
                          updateMedia({
                            chart: {...chart, xMax: Number(e.target.value)},
                          })
                        }
                        className="w-full h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-left text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {(chart.points ?? []).map((pt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={pt.label}
                        onChange={(e) => updateChartPoint(idx, {label: e.target.value})}
                        placeholder={`برچسب ${idx + 1}`}
                        className="flex-1 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        step="any"
                        dir="ltr"
                        value={pt.value}
                        onChange={(e) =>
                          updateChartPoint(idx, {value: Number(e.target.value) || 0})
                        }
                        placeholder="مقدار"
                        className="w-28 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-left text-[var(--text-primary)]"
                      />
                      {(chart.points?.length ?? 0) > 2 && (
                        <button
                          type="button"
                          onClick={() => removeChartPoint(idx)}
                          className="p-2 text-[var(--text-muted)] hover:text-[var(--danger-ink)] cursor-pointer"
                          aria-label="حذف ردیف"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addChartPoint}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-ink)] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>افزودن ردیف داده</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {hasAnyVisual && (
        <div className="pt-2 border-t border-[var(--border-hairline)]">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            پیش‌نمایش نمایش سوال:
          </p>
          <QuestionVisuals media={media} compact={true} />
        </div>
      )}
    </div>
  );
};
