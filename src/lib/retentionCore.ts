// Courbe de rétention d'une vidéo. PUR & testable (aucun I/O).
//
// YouTube découpe chaque vidéo en 100 tranches égales : la tranche n couvre
// ((n-1)/100, n/100] de la durée. `watch` = part des lectures présentes sur la
// tranche (peut dépasser 1 quand un passage est revu). Sur un podcast de 90 min
// une tranche dure 54 s : on ne prétend donc JAMAIS lire « à 30 s » ce que la
// donnée ne permet pas de voir → null.

import { num, toRecords, type AnalyticsTable } from "./analyticsTable.ts";

export interface CurvePoint {
  /** 0,01 → 1 : fin de la tranche. */
  ratio: number;
  /** Part des lectures présentes (1 = 100 %). */
  watch: number;
  /** 0 → 1 : position face aux vidéos YouTube de durée voisine (0,5 = médiane). */
  relative: number | null;
}

export interface Checkpoint {
  /** Instant réellement mesuré par YouTube (le point le plus proche). */
  measuredAtSec: number | null;
  label: string;
  second: number;
  watchPct: number | null;
}

export interface CurveMove {
  from: string;
  to: string;
  fromSecond: number;
  toSecond: number;
  /** Départ : part de l'audience PRÉSENTE qui s'en va. Rebond : points gagnés. */
  value: number;
}

export function parseCurve(t: AnalyticsTable): CurvePoint[] {
  const out: CurvePoint[] = [];
  for (const r of toRecords(t)) {
    const raw = r["elapsedVideoTimeRatio"];
    const ratio = typeof raw === "number" ? raw : Number(raw);
    const watch = num(r, "audienceWatchRatio");
    if (!Number.isFinite(ratio) || watch === null) continue;
    out.push({ ratio, watch, relative: num(r, "relativeRetentionPerformance") });
  }
  return out.sort((a, b) => a.ratio - b.ratio);
}

/** 75 → « 1:15 », 4000 → « 1:06:40 », 4,5 → « 0:04 ». */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const pct = (x: number) => Math.round(x * 1000) / 10;

/**
 * Point de la courbe le PLUS PROCHE de l'instant demandé. null s'il en est trop
 * loin (plus de 15 % et plus d'une demi-seconde) : sur une vidéo de 2 h un point
 * couvre plus d'une minute, et le début de courbe chute trop vite pour prendre un
 * voisin sans le dire.
 */
export function pointNear(
  points: CurvePoint[],
  durationSec: number,
  second: number,
): CurvePoint | null {
  if (points.length === 0 || durationSec <= 0 || second > durationSec) return null;
  const gap = (p: CurvePoint) => Math.abs(p.ratio * durationSec - second);
  const best = points.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  return gap(best) <= Math.max(0.5, second * 0.15) ? best : null;
}

const SHORT_MARKS = [1, 3, 5, 10, 15, 30, 60];
const LONG_MARKS = [30, 60, 120, 300, 600, 1200, 1800, 3600];

export function checkpoints(
  points: CurvePoint[],
  durationSec: number,
  isShort: boolean,
): Checkpoint[] {
  const out: Checkpoint[] = [];
  for (const s of isShort ? SHORT_MARKS : LONG_MARKS) {
    if (s >= durationSec) break;
    const p = pointNear(points, durationSec, s);
    out.push({
      label: formatTimestamp(s),
      second: s,
      measuredAtSec: p ? p.ratio * durationSec : null,
      watchPct: p ? pct(p.watch) : null,
    });
  }
  for (const q of [0.25, 0.5, 0.75, 1]) {
    const p = points.find((x) => x.ratio >= q - 1e-9);
    out.push({
      label: q === 1 ? "fin" : `${q * 100} % de la vidéo`,
      second: Math.round(q * durationSec),
      measuredAtSec: p ? p.ratio * durationSec : null,
      watchPct: p ? pct(p.watch) : null,
    });
  }
  return out;
}

/** Fenêtre d'analyse : 3 tranches (3 % de la vidéo), pour lisser le bruit. */
const SPAN = 3;

function pickSeparated(
  cands: { i: number; value: number }[],
  max: number,
): { i: number; value: number }[] {
  const kept: { i: number; value: number }[] = [];
  for (const c of [...cands].sort((a, b) => b.value - a.value)) {
    if (kept.every((k) => Math.abs(k.i - c.i) > SPAN)) kept.push(c);
    if (kept.length >= max) break;
  }
  return kept.sort((a, b) => a.i - b.i);
}

/**
 * Plus gros départs (part de l'audience PRÉSENTE perdue sur 3 % de vidéo) et
 * passages revus (la courbe remonte). Un seuil évite de nommer du bruit.
 */
export function curveMoves(
  points: CurvePoint[],
  durationSec: number,
  max = 5,
): { drops: CurveMove[]; replays: CurveMove[] } {
  const down: { i: number; value: number }[] = [];
  const up: { i: number; value: number }[] = [];
  for (let i = 0; i + SPAN < points.length; i++) {
    const a = points[i].watch;
    const b = points[i + SPAN].watch;
    if (a <= 0) continue;
    const loss = (a - b) / a;
    if (loss >= 0.03) down.push({ i, value: loss });
    if (b - a >= 0.01 && -loss >= 0.03) up.push({ i, value: b - a });
  }
  // Un point compte tous ceux qui ont vu AU MOINS UN BOUT de sa tranche : celui qui
  // part pendant la tranche i y est encore compté et ne manque qu'à la suivante. Un
  // départ se date donc par les DÉBUTS de tranche, un passage revu par les fins.
  const startOf = (i: number) => (i > 0 ? points[i - 1].ratio : 0) * durationSec;
  const endOf = (i: number) => points[i].ratio * durationSec;
  const toMove = (at: (i: number) => number) => (c: { i: number; value: number }): CurveMove => {
    const s0 = at(c.i);
    const s1 = at(c.i + SPAN);
    return {
      from: formatTimestamp(s0),
      to: formatTimestamp(s1),
      fromSecond: Math.round(s0 * 10) / 10,
      toSecond: Math.round(s1 * 10) / 10,
      value: pct(c.value),
    };
  };
  return {
    drops: pickSeparated(down, max).map(toMove(startOf)),
    replays: pickSeparated(up, max).map(toMove(endOf)),
  };
}
