"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatTimestamp } from "@/lib/retentionCore";
import type { CurvePoint } from "@/lib/retentionCore";

const H = 280;
const M = { top: 12, right: 14, bottom: 28, left: 50 };
const PH = H - M.top - M.bottom;

const pct = (x: number) => `${Math.round(x * 100)} %`;

/** Courbe de rétention : une seule série, lecture au survol, au doigt ou au clavier. */
export function RetentionChart({ points, durationSec }: { points: CurvePoint[]; durationSec: number }) {
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Dessiné à la largeur réelle : les graduations restent lisibles sur téléphone.
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const PW = W - M.left - M.right;

  const { max, ticks, line } = useMemo(() => {
    const top = Math.max(1, ...points.map((p) => p.watch));
    const max = Math.ceil(top * 4) / 4;
    const step = max > 2 ? 0.5 : 0.25;
    const ticks: number[] = [];
    for (let v = 0; v <= max + 1e-9; v += step) ticks.push(v);
    const line = points
      .map((p, i) => `${i ? "L" : "M"}${(M.left + p.ratio * PW).toFixed(1)},${(M.top + PH - (p.watch / max) * PH).toFixed(1)}`)
      .join("");
    return { max, ticks, line };
  }, [points, PW]);

  const x = (r: number) => M.left + r * PW;
  const y = (w: number) => M.top + PH - (w / max) * PH;

  const pick = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return;
    const r = ((clientX - rect.left) / rect.width) * W;
    const t = (r - M.left) / PW;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.ratio - t) < Math.abs(points[best].ratio - t)) best = i;
    });
    setAt(best);
  };

  const p = at === null ? null : points[at];
  const start = at !== null && at > 0 ? points[at - 1].ratio * durationSec : 0;
  const left = p ? (x(p.ratio) / W) * 100 : 0;

  return (
    <div ref={box} className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-brand"
        role="img"
        aria-label="Courbe de rétention : part des spectateurs encore présents au fil de la vidéo. Flèches gauche et droite pour parcourir."
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const d = e.key === "ArrowRight" ? 1 : -1;
          setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? (d > 0 ? -1 : points.length)) + d)));
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={M.left}
              x2={W - M.right}
              y1={y(v)}
              y2={y(v)}
              stroke={v === 0 ? "var(--muted)" : "var(--line)"}
              strokeWidth={1}
            />
            <text x={M.left - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">
              {pct(v)}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((q) => (
          <text
            key={q}
            x={x(q)}
            y={H - 8}
            textAnchor={q === 0 ? "start" : q === 1 ? "end" : "middle"}
            fontSize={12}
            fill="var(--muted)"
          >
            {formatTimestamp(q * durationSec)}
          </text>
        ))}
        <path d={line} fill="none" stroke="var(--brand)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {p && (
          <g pointerEvents="none">
            <line x1={x(p.ratio)} x2={x(p.ratio)} y1={M.top} y2={M.top + PH} stroke="var(--muted)" strokeWidth={1} />
            <circle cx={x(p.ratio)} cy={y(p.watch)} r={5} fill="var(--brand)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {p && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-sm"
          style={left > 60 ? { right: `${100 - left + 2}%` } : { left: `${left + 2}%` }}
        >
          <div className="text-sm font-semibold tabular-nums">{pct(p.watch)} encore présents</div>
          <div className="text-muted tabular-nums">
            de {formatTimestamp(start)} à {formatTimestamp(p.ratio * durationSec)}
          </div>
        </div>
      )}
    </div>
  );
}
