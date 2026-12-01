// Service CTR / rétention (§5), VENTILÉ PAR FORMAT (principe non négociable :
// Shorts et vidéos longues ne se lisent jamais ensemble).
//
//  • CTR : Reporting API (`channel_reach_basic_a1`). Ce rapport n'expose AUCUNE
//    dimension de format, mais il expose `video_id` → on classe chaque vidéo via
//    sa durée réelle (déjà connue de l'app) et on pondère par les impressions.
//  • Rétention / vues / watch time : API Analytics, dimension `creatorContentType`
//    (SHORTS / VIDEO_ON_DEMAND) → séparation native.
//
// Concurrents = indisponible (données privées). Serveur uniquement.

import { listTokens } from "./oauthStore";
import { getValidAccessToken } from "./googleOAuth";
import { analyzeMyChannel } from "./channelService";
import { getRealCtr, type CtrOutcome } from "./reportingService";
import type { FormatResolver } from "./reportingCore";
import type { CtrReport, CtrFormatBlock, LabeledMetric, VideoFormat } from "./types";
import {
  normalizeContentType,
  CONTENT_TYPE_SHORTS,
  CONTENT_TYPE_VOD,
} from "./contentType";

const DAY = 86_400_000;
const WINDOW_DAYS = 28;

function ymd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// ───────────────────────── API Analytics ─────────────────────────

interface AnalyticsRow {
  views?: number;
  watchMin?: number;
  avgViewPct?: number;
}

const METRICS = "views,estimatedMinutesWatched,averageViewPercentage";

function analyticsUrl(days: number, dimensions?: string): string {
  const end = Date.now() - DAY; // latence des données YT
  const start = end - days * DAY;
  const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  url.searchParams.set("ids", "channel==MINE");
  url.searchParams.set("startDate", ymd(start));
  url.searchParams.set("endDate", ymd(end));
  url.searchParams.set("metrics", METRICS);
  if (dimensions) url.searchParams.set("dimensions", dimensions);
  return url.toString();
}

interface AnalyticsResponse {
  columnHeaders?: { name?: string }[];
  rows?: (string | number)[][];
}

async function callAnalytics(
  at: string,
  dimensions?: string,
): Promise<AnalyticsResponse> {
  const res = await fetch(analyticsUrl(WINDOW_DAYS, dimensions), {
    headers: { Authorization: `Bearer ${at}` },
  });
  if (!res.ok)
    throw new Error(`Analytics API ${res.status} : ${await res.text()}`);
  return (await res.json()) as AnalyticsResponse;
}

/** Lit une ligne via les EN-TÊTES (jamais par position devinée). */
function readRow(
  headers: { name?: string }[] | undefined,
  row: (string | number)[] | undefined,
): AnalyticsRow {
  if (!headers || !row) return {};
  const idx = (name: string) => headers.findIndex((h) => h.name === name);
  const num = (name: string): number | undefined => {
    const i = idx(name);
    const v = i >= 0 ? row[i] : undefined;
    return typeof v === "number" ? v : undefined;
  };
  return {
    views: num("views"),
    watchMin: num("estimatedMinutesWatched"),
    avgViewPct: num("averageViewPercentage"),
  };
}

/** Analytics global (tous formats) — les totaux restent utiles. */
async function fetchGlobal(at: string): Promise<AnalyticsRow> {
  const j = await callAnalytics(at);
  return readRow(j.columnHeaders, j.rows?.[0]);
}

/** Analytics ventilé par `creatorContentType` → { short, long }. */
async function fetchByFormat(
  at: string,
): Promise<Partial<Record<VideoFormat, AnalyticsRow>>> {
  const j = await callAnalytics(at, "creatorContentType");
  const typeIdx = (j.columnHeaders ?? []).findIndex(
    (h) => h.name === "creatorContentType",
  );
  const out: Partial<Record<VideoFormat, AnalyticsRow>> = {};
  for (const row of j.rows ?? []) {
    const kind = normalizeContentType(typeIdx >= 0 ? String(row[typeIdx]) : "");
    // Seuls Shorts et vidéo à la demande sont mappés : liveStream / story ne
    // sont ni des Shorts ni des vidéos longues → jamais fondus d'office.
    if (kind === CONTENT_TYPE_SHORTS) out.short = readRow(j.columnHeaders, row);
    else if (kind === CONTENT_TYPE_VOD) out.long = readRow(j.columnHeaders, row);
  }
  // Ni Shorts ni longues reconnus : l'API a répondu mais pas comme attendu.
  // On lève avec CE QU'ON A VU, pour ne pas retomber dans l'échec muet.
  if (!out.short && !out.long) {
    const heads = (j.columnHeaders ?? []).map((h) => h.name ?? "?").join(",");
    const vals = (j.rows ?? [])
      .slice(0, 6)
      .map((r) => (typeIdx >= 0 ? String(r[typeIdx]) : "?"))
      .join("|");
    throw new Error(
      `creatorContentType non exploitable — ${(j.rows ?? []).length} ligne(s), en-tetes [${heads}], valeurs [${vals}]`,
    );
  }
  return out;
}

// ───────────────────────── Assemblage des métriques ─────────────────────────

const SRC = `YouTube Analytics (${WINDOW_DAYS} j)`;

function metric(
  value: number | undefined,
  unit: string,
  source: string,
): LabeledMetric {
  return value == null
    ? { status: "unavailable" }
    : { status: "real", value, unit, source };
}

/** CTR d'un format en métrique étiquetée (fraction 0..1 pour l'affichage). */
function ctrMetric(
  part: { impressions: number; ctr: number | null } | undefined,
  days: number,
): LabeledMetric {
  if (!part || part.ctr == null || part.impressions <= 0)
    return {
      status: "unavailable",
      note: "Aucune impression mesurée pour ce format sur la période.",
    };
  return {
    status: "real",
    value: part.ctr,
    unit: "%",
    source: `YouTube Reporting (${days} j, ${part.impressions.toLocaleString(
      "fr-FR",
    )} impressions)`,
  };
}

/** Traduit le résultat Reporting GLOBAL en métrique étiquetée (§0). */
function mapCtr(o: CtrOutcome): LabeledMetric {
  if (o.status === "real") {
    return {
      status: "real",
      value: o.ctr,
      unit: "%",
      source: `YouTube Reporting (${o.days} j, ${o.impressions.toLocaleString(
        "fr-FR",
      )} impressions)`,
    };
  }
  // pending / unavailable → jamais de valeur inventée, juste une note claire.
  return { status: "unavailable", note: o.note };
}

function block(
  ctr: LabeledMetric,
  a: AnalyticsRow | undefined,
): CtrFormatBlock {
  return {
    ctr,
    retention: metric(
      a?.avgViewPct != null ? a.avgViewPct / 100 : undefined,
      "%",
      SRC,
    ),
    watchTimeMin: metric(a?.watchMin, "min", SRC),
    views28: metric(a?.views, "vues", SRC),
  };
}

// ───────────────────────── Résolveur de format ─────────────────────────

/**
 * Construit `videoId → format` à partir des vraies durées de la chaîne
 * (classification déjà faite par le moteur d'outliers). En cas d'échec, renvoie
 * un résolveur vide : le CTR global reste affiché, la ventilation devient
 * « indisponible » — jamais une répartition devinée (§0).
 */
async function buildFormatResolver(): Promise<{
  formatOf: FormatResolver;
  known: number;
}> {
  try {
    const mine = await analyzeMyChannel({});
    const map = new Map<string, VideoFormat>();
    for (const s of mine.scored ?? []) map.set(s.video.id, s.video.format);
    return { formatOf: (id) => map.get(id), known: map.size };
  } catch {
    return { formatOf: () => undefined, known: 0 };
  }
}

// ───────────────────────── Point d'entrée ─────────────────────────

export async function getCtrReport(
  opts: { channelId?: string } = {},
): Promise<CtrReport> {
  const tokens = await listTokens();
  const tok = opts.channelId
    ? tokens.find((t) => t.channelId === opts.channelId)
    : tokens[0];
  const unavailable: CtrReport = {
    status: "no-credentials",
    message: "Connecte ta chaîne (OAuth) pour le CTR et la rétention réels.",
    ctr: { status: "unavailable" },
    retention: { status: "unavailable" },
  };
  if (!tok) return unavailable;

  try {
    const at = await getValidAccessToken(tok.channelId);
    if (!at) return unavailable;

    const { formatOf, known } = await buildFormatResolver();

    // Analytics (global + par format) et Reporting en parallèle.
    // getRealCtr ne lève jamais → un échec CTR ne casse pas la rétention.
    let perFormatError: string | undefined;
    const [global, perFormat, ctrOutcome] = await Promise.all([
      fetchGlobal(at),
      fetchByFormat(at).catch((e) => {
        perFormatError = e instanceof Error ? e.message : String(e);
        return {} as Partial<Record<VideoFormat, AnalyticsRow>>;
      }),
      getRealCtr(at, tok.channelId, formatOf),
    ]);

    const bf = ctrOutcome.status === "real" ? ctrOutcome.byFormat : undefined;
    const days = ctrOutcome.status === "real" ? ctrOutcome.days : WINDOW_DAYS;

    // Part d'impressions non rattachable à un format (vidéo hors échantillon).
    let unattributedNote: string | undefined;
    if (bf && bf.all.impressions > 0) {
      const share = bf.unknownImpressions / bf.all.impressions;
      if (share > 0.05) {
        unattributedNote = `${Math.round(share * 100)} % des impressions viennent de vidéos hors de l'échantillon analysé (${known} vidéos connues) : elles comptent dans le total, pas dans la ventilation par format.`;
      }
    }

    return {
      status: "ok",
      ctr: mapCtr(ctrOutcome),
      retention: metric(
        global.avgViewPct != null ? global.avgViewPct / 100 : undefined,
        "%",
        SRC,
      ),
      watchTimeMin: metric(global.watchMin, "min", SRC),
      views28: metric(global.views, "vues", SRC),
      shorts: block(ctrMetric(bf?.short, days), perFormat.short),
      longs: block(ctrMetric(bf?.long, days), perFormat.long),
      unattributedNote,
      perFormatError,
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : String(e),
      ctr: { status: "unavailable" },
      retention: { status: "unavailable" },
    };
  }
}
