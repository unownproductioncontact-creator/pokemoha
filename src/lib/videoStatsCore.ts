// Règles PURES des statistiques vidéo par vidéo (aucun I/O).

import { num, str, type AnalyticsRecord } from "./analyticsTable.ts";
import { normalizeContentType, CONTENT_TYPE_SHORTS, CONTENT_TYPE_VOD } from "./contentType.ts";

export type StatsFormat = "short" | "long" | "live" | "unknown";

/** Format annoncé par YouTube ; à défaut, la durée tranche seulement quand elle
 *  ne laisse aucun doute (un Short peut durer jusqu'à 3 min). */
export function statsFormat(contentType: string | null, durationSec: number): StatsFormat {
  const k = contentType ? normalizeContentType(contentType) : "";
  if (k === CONTENT_TYPE_SHORTS) return "short";
  if (k === CONTENT_TYPE_VOD) return "long";
  if (k === "LIVESTREAM") return "live";
  if (durationSec > 180) return "long";
  if (durationSec > 0 && durationSec <= 60) return "short";
  return "unknown";
}

/** Identifiant de vidéo depuis un lien (watch, shorts, live, youtu.be, Studio) ou un ID. */
export function parseVideoId(input: string): string | null {
  const raw = input.trim();
  if (/^[\w-]{11}$/.test(raw)) return raw;
  const m = raw.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|video\/))([\w-]{11})(?![\w-])/i,
  );
  return m ? m[1] : null;
}

/** Les journées de YouTube Analytics sont celles de Californie. */
export function pacificDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function addDays(day: string, n: number): string {
  const t = Date.parse(`${day}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export interface DayPoint {
  day: string;
  /** 0 = jour de publication (heure de Californie). */
  age: number;
  views: number;
  cumulative: number;
}

/**
 * Série jour par jour depuis la publication. Un jour sans ligne vaut 0 tant
 * qu'il est couvert par les données (≤ dataUntil) ; au-delà il n'existe pas.
 */
export function dailySeries(
  rows: AnalyticsRecord[],
  publishedDay: string,
  dataUntil: string,
): DayPoint[] {
  const byDay = new Map<string, number>();
  for (const r of rows) {
    const d = str(r, "day");
    if (d) byDay.set(d, num(r, "views") ?? 0);
  }
  const out: DayPoint[] = [];
  let cumulative = 0;
  for (let age = 0, day = publishedDay; day <= dataUntil && age < 4000; age++, day = addDays(day, 1)) {
    const views = byDay.get(day) ?? 0;
    cumulative += views;
    out.push({ day, age, views, cumulative });
  }
  return out;
}

export const AGE_MARKS = [0, 1, 3, 7, 14, 28] as const;

/** Vues cumulées à âge égal. null = âge pas encore atteint par les données. */
export function viewsAtAges(series: DayPoint[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const a of AGE_MARKS) out[a === 0 ? "J0" : `J+${a}`] = series[a]?.cumulative ?? null;
  return out;
}

/** CTR par vidéo : l'échelle (fraction ou %) se décide sur le TOTAL, jamais vidéo
 *  par vidéo — un 0,9 isolé serait ambigu. */
export function ctrScale(entries: { impressions: number; clicks: number }[]): number {
  let i = 0;
  let c = 0;
  for (const e of entries) {
    i += e.impressions;
    c += e.clicks;
  }
  return i > 0 && c / i > 1 ? 0.01 : 1;
}
