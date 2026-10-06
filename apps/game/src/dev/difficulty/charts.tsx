/**
 * Графики страницы «Лаборатория сложности» — SVG без внешних библиотек.
 *
 * Три вида: кривая по волнам с полосой разброса, столбики по волнам и тепловая карта «условие ×
 * волна». Цвета — переменные CSS страницы (`difficulty.css`), поэтому графики читаются и в светлой, и
 * в тёмной теме.
 */

import type { ReactElement } from 'react';

/** Серия кривой: середина, полоса и подпись. */
export interface Series {
  label: string;
  color: string;
  /** Значение по волнам; `NaN` — точки нет. */
  mid: readonly number[];
  /** Полоса разброса: нижняя и верхняя граница по волнам. */
  band?: { lo: readonly number[]; hi: readonly number[] };
  /** Внешняя, бледная полоса. */
  outer?: { lo: readonly number[]; hi: readonly number[] };
}

/** Метка цели: волна, значение и допуск. */
export interface TargetMark {
  wave: number;
  value: number;
  tolerance: number;
  color: string;
  label: string;
}

const W = 720;
const H = 260;
const PAD = { left: 48, right: 16, top: 28, bottom: 32 };

function scaleX(waves: number): (w: number) => number {
  const span = Math.max(1, waves - 1);
  return (w) => PAD.left + ((w - 1) / span) * (W - PAD.left - PAD.right);
}

function scaleY(max: number): (v: number) => number {
  return (v) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
}

function path(points: readonly [number, number][]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

function area(
  lo: readonly number[],
  hi: readonly number[],
  x: (w: number) => number,
  y: (v: number) => number,
): string {
  const top: [number, number][] = hi.map((v, i) => [x(i + 1), y(v)]);
  const bottom: [number, number][] = lo.map((v, i) => [x(i + 1), y(v)] as [number, number]).reverse();
  return `${path([...top, ...bottom])} Z`;
}

/** Оси и сетка: волны по X, значение по Y. */
function Axes(props: { waves: number; max: number; ticks: readonly number[]; unit: string }): ReactElement {
  const x = scaleX(props.waves);
  const y = scaleY(props.max);
  const waves = Array.from({ length: props.waves }, (_, i) => i + 1);
  return (
    <g className="axes">
      {props.ticks.map((t) => (
        <g key={`y${t}`}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
          <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end">
            {String(t)}
          </text>
        </g>
      ))}
      {waves.map((w) => (
        <text key={`x${w}`} x={x(w)} y={H - PAD.bottom + 16} textAnchor="middle">
          {String(w)}
        </text>
      ))}
      <text x={W - PAD.right} y={H - 4} textAnchor="end" className="axis-label">
        волна
      </text>
      <text x={4} y={12} className="axis-label">
        {props.unit}
      </text>
    </g>
  );
}

/**
 * Кривая по волнам: у каждой серии — середина, полоса и бледная внешняя полоса; метки целей — кружок
 * с усами допуска.
 */
export function CurveChart(props: {
  waves: number;
  max: number;
  ticks: readonly number[];
  unit: string;
  series: readonly Series[];
  targets?: readonly TargetMark[];
  /** Коридоры нормы (D331): нижняя и верхняя граница пунктиром. */
  corridors?: readonly { lo: readonly number[]; hi: readonly number[]; color: string; label: string }[];
  onWave?: (wave: number) => void;
  selectedWave?: number;
}): ReactElement {
  const x = scaleX(props.waves);
  const y = scaleY(props.max);
  const clamp = (v: number): number => Math.max(0, Math.min(props.max, v));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img">
      <Axes waves={props.waves} max={props.max} ticks={props.ticks} unit={props.unit} />
      {props.selectedWave !== undefined && (
        <line
          x1={x(props.selectedWave)}
          x2={x(props.selectedWave)}
          y1={PAD.top}
          y2={H - PAD.bottom}
          className="cursor"
        />
      )}
      {props.series.map((s) => (
        <g key={s.label}>
          {s.outer !== undefined && (
            <path d={area(s.outer.lo.map(clamp), s.outer.hi.map(clamp), x, y)} fill={s.color} opacity={0.08} />
          )}
          {s.band !== undefined && (
            <path d={area(s.band.lo.map(clamp), s.band.hi.map(clamp), x, y)} fill={s.color} opacity={0.2} />
          )}
          <path
            d={path(s.mid.flatMap((v, i): [number, number][] => (Number.isNaN(v) ? [] : [[x(i + 1), y(clamp(v))]])))}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
          />
          {s.mid.map((v, i) =>
            Number.isNaN(v) ? null : <circle key={i} cx={x(i + 1)} cy={y(clamp(v))} r={2.5} fill={s.color} />,
          )}
        </g>
      ))}
      {props.corridors?.map((c) =>
        [c.lo, c.hi].map((edge, k) => (
          <path
            key={`${c.label}${k}`}
            d={path(edge.map((v, i): [number, number] => [x(i + 1), y(clamp(v))]))}
            fill="none"
            stroke={c.color}
            strokeWidth={1.2}
            strokeDasharray="5 4"
            opacity={0.8}
          />
        )),
      )}
      {props.targets?.map((t) => (
        <g key={`${t.label}${t.wave}`}>
          <line
            x1={x(t.wave)}
            x2={x(t.wave)}
            y1={y(clamp(t.value - t.tolerance))}
            y2={y(clamp(t.value + t.tolerance))}
            stroke={t.color}
            strokeWidth={3}
          />
          <circle cx={x(t.wave)} cy={y(t.value)} r={5} fill="none" stroke={t.color} strokeWidth={2} />
        </g>
      ))}
      {props.onWave !== undefined &&
        Array.from({ length: props.waves }, (_, i) => (
          <rect
            key={`hit${i}`}
            x={x(i + 1) - (W - PAD.left - PAD.right) / Math.max(1, props.waves - 1) / 2}
            y={PAD.top}
            width={(W - PAD.left - PAD.right) / Math.max(1, props.waves - 1)}
            height={H - PAD.top - PAD.bottom}
            fill="transparent"
            onClick={() => props.onWave?.(i + 1)}
          >
            <title>{`волна ${i + 1}`}</title>
          </rect>
        ))}
    </svg>
  );
}

/** Столбики по волнам: у каждой серии свой столбик в группе волны. */
export function BarsChart(props: {
  waves: number;
  max: number;
  ticks: readonly number[];
  unit: string;
  series: readonly { label: string; color: string; values: readonly number[] }[];
}): ReactElement {
  const x = scaleX(props.waves);
  const y = scaleY(props.max);
  const slot = (W - PAD.left - PAD.right) / Math.max(1, props.waves - 1);
  const width = Math.max(2, (slot * 0.7) / Math.max(1, props.series.length));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img">
      <Axes waves={props.waves} max={props.max} ticks={props.ticks} unit={props.unit} />
      {props.series.map((s, k) =>
        s.values.map((v, i) => {
          const left = x(i + 1) - (width * props.series.length) / 2 + k * width;
          const top = y(Math.min(props.max, v));
          return (
            <rect key={`${s.label}${i}`} x={left} y={top} width={width} height={H - PAD.bottom - top} fill={s.color}>
              <title>{`${s.label}, волна ${i + 1}: ${v.toFixed(2)}`}</title>
            </rect>
          );
        }),
      )}
    </svg>
  );
}

/** Знак вердикта коридора в ячейке: ▲ — скачок, ▼ — просадка (D331). */
const MARK: Readonly<Record<'dip' | 'spike' | 'none', string>> = { dip: '▼', spike: '▲', none: '' };

/** Цвет ячейки тепловой карты: 0 ‰ — светлая, 1000 ‰ — насыщенная. */
function heat(value: number, max: number): string {
  const t = Math.max(0, Math.min(1, value / max));
  const hue = 120 - 120 * t;
  return `hsl(${hue.toFixed(0)} 70% ${(70 - 30 * t).toFixed(0)}%)`;
}

/** Тепловая карта: строки — условия, столбцы — волны, ячейка — значение; клик открывает волну. */
export function Heatmap(props: {
  rows: readonly { label: string; values: readonly number[]; marks?: readonly ('dip' | 'spike' | null)[] }[];
  waves: number;
  max: number;
  onCell?: (row: number, wave: number) => void;
}): ReactElement {
  const cell = 40;
  const left = 300;
  const height = 24;
  const width = left + props.waves * cell + 8;
  const total = 24 + props.rows.length * height;
  return (
    <svg viewBox={`0 0 ${width} ${total}`} className="chart heatmap" role="img" style={{ maxWidth: width }}>
      {Array.from({ length: props.waves }, (_, i) => (
        <text key={`h${i}`} x={left + i * cell + cell / 2} y={16} textAnchor="middle">
          {String(i + 1)}
        </text>
      ))}
      {props.rows.map((row, r) => (
        <g key={row.label}>
          <text x={left - 8} y={24 + r * height + 16} textAnchor="end">
            {row.label}
          </text>
          {row.values.map((v, i) => (
            <g key={i} onClick={() => props.onCell?.(r, i + 1)} className="heat-cell">
              <rect
                x={left + i * cell}
                y={24 + r * height}
                width={cell - 2}
                height={height - 2}
                fill={heat(v, props.max)}
              />
              <text
                x={left + i * cell + cell / 2 - 1}
                y={24 + r * height + 16}
                textAnchor="middle"
                className="heat-value"
              >
                {Number.isNaN(v) ? '·' : `${Math.round(v)}${MARK[row.marks?.[i] ?? 'none']}`}
              </text>
              <title>{`${row.label}, волна ${i + 1}: ${Math.round(v)}`}</title>
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}
