'use client';
import { useRef, useState } from 'react';

// Single-series charts in the brand ink (var(--chart)). Thin marks, recessive grid, hover tooltips.
const W = 800;
const fmtAxis = (v: number) => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${+(v / 1e3).toFixed(0)}k` : String(Math.round(v)));
const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
};

export function LineChart({ points, format, height = 260, label }: {
  points: { x: string; y: number }[]; format: (v: number) => string; height?: number; label: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 56, r: 16, t: 12, b: 28 };
  const max = niceMax(Math.max(0, ...points.map((p) => p.y)));
  const iw = W - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const every = Math.max(1, Math.ceil(points.length / 8));

  function move(e: React.MouseEvent) {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / iw) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  }

  if (!points.length) return <p className="muted">—</p>;
  const h = hover != null ? points[hover] : null;
  return (
    <div className="chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onMouseMove={move} onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} className="grid" />
            <text x={pad.l - 8} y={y(max * f) + 4} textAnchor="end" className="axis">{fmtAxis(max * f)}</text>
          </g>
        ))}
        {points.map((p, i) => (i % every === 0 || i === points.length - 1) && (
          <text key={i} x={x(i)} y={height - 8} textAnchor="middle" className="axis">{p.x}</text>
        ))}
        <path d={path} className="line" />
        {points.length <= 45 && points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.y)} r={3.5} className="dot" />)}
        {h && hover != null && <>
          <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="crosshair" />
          <circle cx={x(hover)} cy={y(h.y)} r={5} className="dot hot" />
        </>}
      </svg>
      {h && hover != null && (
        <div className="tip" style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(h.y) / height) * 100}%` }}>
          <div className="tip-label">{h.x}</div><div className="tip-value">{format(h.y)}</div>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars in HTML so labels keep their size at any card width; full value in each row's tooltip. */
export function BarChart({ bars, format, label }: { bars: { label: string; value: number }[]; format: (v: number) => string; label: string }) {
  if (!bars.length) return <p className="muted">—</p>;
  const max = niceMax(Math.max(...bars.map((b) => b.value)));
  return (
    <div className="hbars" role="list" aria-label={label}>
      {bars.map((b) => (
        <div key={b.label} className="hbar" role="listitem" title={`${b.label}: ${format(b.value)}`}>
          <span className="hbar-label">{b.label}</span>
          <span className="hbar-track"><span className="hbar-fill" style={{ display: 'block', width: `${Math.max(1, (b.value / max) * 100)}%` }} /></span>
          <span className="hbar-value">{format(b.value)}</span>
        </div>
      ))}
    </div>
  );
}
