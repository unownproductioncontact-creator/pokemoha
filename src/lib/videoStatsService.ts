// Statistiques RÉELLES vidéo par vidéo de MES chaînes (YouTube Analytics, OAuth).
// Lecture seule. Serveur uniquement. Une donnée absente reste null : jamais de 0
// inventé, jamais d'estimation (§0).

import { listTokens, type OAuthToken } from "./oauthStore";
import { getValidAccessToken } from "./googleOAuth";
import { getRecentUploads, getVideosByIds } from "./youtube";
import { getReachByVideo } from "./reportingService";
import { withCache } from "./cache";
import { num, str, toRecords, type AnalyticsRecord, type AnalyticsTable } from "./analyticsTable";
import { checkpoints, curveMoves, parseCurve, type Checkpoint, type CurveMove, type CurvePoint } from "./retentionCore";
import { addDays, ctrScale, dailySeries, pacificDay, parseVideoId, statsFormat, viewsAtAges, type DayPoint, type StatsFormat } from "./videoStatsCore";
import type { YtVideo } from "./types";

const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";
const HTTP_TIMEOUT_MS = 20_000;
const CACHE_MS = 30 * 60_000;

/** Erreur dont le message est destiné à l'utilisateur. */
export class StatsError extends Error {}

const VIDEO_METRICS = [
  "views",
  "engagedViews",
  "estimatedMinutesWatched",
  "averageViewDuration",
  "averageViewPercentage",
  "likes",
  "comments",
  "shares",
  "subscribersGained",
  "subscribersLost",
];

export interface VideoStats {
  id: string;
  title: string;
  url: string;
  format: StatsFormat;
  publishedAt: string;
  durationSec: number;
  privacy: string | null;
  /** Compteur public, à jour maintenant. */
  viewsNow: number;
  views: number | null;
  engagedViews: number | null;
  watchHours: number | null;
  avgViewSec: number | null;
  avgViewPct: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  subscribersGained: number | null;
  subscribersLost: number | null;
  /** Miniature, sur la fenêtre `ctrDays` : null pour une vidéo sans impression mesurée. */
  ctrPct: number | null;
  impressions: number | null;
}

export interface VideoList {
  channel: string;
  /** Dernier jour (Californie) couvert par YouTube Analytics. */
  dataUntil: string | null;
  ctrDays: number | null;
  videos: VideoStats[];
}

export interface VideoDetail {
  channel: string;
  dataUntil: string | null;
  ctrDays: number | null;
  video: VideoStats;
  viewsAtAge: Record<string, number | null>;
  daily: DayPoint[];
}

export type Viewers = "all" | "subscribers" | "non_subscribers";

export interface RetentionReport {
  channel: string;
  id: string;
  title: string;
  format: StatsFormat;
  durationSec: number;
  viewers: Viewers;
  /** Durée d'une tranche de la courbe : en dessous, rien n'est lisible. */
  resolutionSec: number;
  checkpoints: Checkpoint[];
  drops: CurveMove[];
  replays: CurveMove[];
  points: CurvePoint[];
}

// ───────────────────────── Accès ─────────────────────────

async function queryAnalytics(
  at: string,
  params: Record<string, string>,
): Promise<AnalyticsRecord[]> {
  const url = new URL(ANALYTICS);
  url.searchParams.set("ids", "channel==MINE");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${at}` },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? "";
    } catch {
      /* corps illisible */
    }
    throw new StatsError(`YouTube Analytics a refusé la demande (${res.status})${detail ? ` : ${detail.slice(0, 300)}` : ""}.`);
  }
  return toRecords((await res.json()) as AnalyticsTable);
}

interface Access {
  token: OAuthToken;
  at: string;
  name: string;
}

const channelName = (t: OAuthToken) => t.handle || t.channelTitle || t.channelId;

async function access(token: OAuthToken): Promise<Access> {
  const at = await getValidAccessToken(token.channelId);
  if (!at) throw new StatsError(`Accès YouTube expiré pour ${channelName(token)} : Paramètres → « Connecter ma chaîne ».`);
  return { token, at, name: channelName(token) };
}

async function requireTokens(): Promise<OAuthToken[]> {
  const tokens = await listTokens();
  if (tokens.length === 0) throw new StatsError("Aucune chaîne YouTube connectée : Paramètres → « Connecter ma chaîne ».");
  return tokens;
}

/** Chaîne demandée (nom, @pseudo ou identifiant) ; absente = la chaîne principale. */
export async function resolveChannelAccess(ref?: string): Promise<Access> {
  const tokens = await requireTokens();
  if (!ref) return access(tokens[0]);
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const hit = tokens.find((t) => [t.channelId, t.handle, t.channelTitle].some((x) => x && norm(x) === norm(ref)));
  if (!hit) throw new StatsError(`Chaîne « ${ref} » non connectée. Chaînes connectées : ${tokens.map(channelName).join(", ")}.`);
  return access(hit);
}

/** Vidéo + accès de la chaîne à laquelle elle appartient. */
async function resolveVideo(input: string): Promise<{ video: YtVideo; acc: Access }> {
  const id = parseVideoId(input);
  if (!id) throw new StatsError(`Vidéo non reconnue : « ${input.slice(0, 80)} ». Donner un lien YouTube ou un identifiant de 11 caractères.`);
  const tokens = await requireTokens();
  // Une vidéo privée n'est visible qu'avec le jeton de SA chaîne : on les essaie tous.
  for (const t of tokens) {
    const acc = await access(t).catch(() => null);
    if (!acc) continue;
    const [video] = await getVideosByIds([id], acc.at);
    if (!video) continue;
    if (video.channelId === t.channelId) return { video, acc };
    const owner = tokens.find((x) => x.channelId === video.channelId);
    if (owner) return { video, acc: await access(owner) };
    throw new StatsError(`« ${video.title} » est sur la chaîne ${video.channelTitle}, qui n'est pas connectée : ses statistiques sont privées.`);
  }
  throw new StatsError("Vidéo introuvable (supprimée, ou privée sur une chaîne non connectée).");
}

/** Dernier jour réellement couvert : YouTube Analytics a 2 à 3 jours de retard. */
async function dataUntil(acc: Access): Promise<string | null> {
  return withCache<string | null>(`stats-until:v1:${acc.token.channelId}`, CACHE_MS, async () => {
    const today = pacificDay(new Date());
    const rows = await queryAnalytics(acc.at, {
      startDate: addDays(today, -14),
      endDate: today,
      metrics: "views",
      dimensions: "day",
    });
    return rows.map((r) => str(r, "day")).filter((d): d is string => !!d).sort().at(-1) ?? null;
  });
}

async function reach(acc: Access) {
  const r = await getReachByVideo(acc.at, acc.token.channelId);
  return r ? { ...r, scale: ctrScale([...r.byVideo.values()]) } : null;
}

function buildStats(
  v: YtVideo,
  r: AnalyticsRecord | undefined,
  contentType: string | null,
  rc: Awaited<ReturnType<typeof reach>>,
): VideoStats {
  const c = rc?.byVideo.get(v.id);
  const minutes = num(r, "estimatedMinutesWatched");
  const format = statsFormat(contentType, v.durationSec);
  return {
    id: v.id,
    title: v.title,
    url: format === "short" ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`,
    format,
    publishedAt: v.publishedAt,
    durationSec: v.durationSec,
    privacy: v.privacyStatus ?? null,
    viewsNow: v.views,
    views: num(r, "views"),
    engagedViews: num(r, "engagedViews"),
    watchHours: minutes === null ? null : Math.round(minutes / 6) / 10,
    avgViewSec: num(r, "averageViewDuration"),
    avgViewPct: num(r, "averageViewPercentage"),
    likes: num(r, "likes"),
    comments: num(r, "comments"),
    shares: num(r, "shares"),
    subscribersGained: num(r, "subscribersGained"),
    subscribersLost: num(r, "subscribersLost"),
    ctrPct: rc && c && c.impressions > 0 ? Math.round((c.clicks / c.impressions) * rc.scale * 10_000) / 100 : null,
    impressions: c?.impressions ?? null,
  };
}

/** Métriques de plusieurs vidéos depuis `start`, avec leur format selon YouTube. */
async function metricsFor(acc: Access, ids: string[], start: string): Promise<Map<string, { row: AnalyticsRecord; type: string | null }>> {
  const base = {
    startDate: start,
    endDate: pacificDay(new Date()),
    filters: `video==${ids.join(",")}`,
    maxResults: "200",
    sort: "-views",
  };
  const [rows, types] = await Promise.all([
    queryAnalytics(acc.at, { ...base, dimensions: "video", metrics: VIDEO_METRICS.join(",") }),
    // Séparé : si YouTube refuse cette dimension, les statistiques restent servies.
    queryAnalytics(acc.at, { ...base, dimensions: "video,creatorContentType", metrics: "views" }).catch(() => [] as AnalyticsRecord[]),
  ]);
  const typeOf = new Map<string, string>();
  for (const t of types) {
    const id = str(t, "video");
    const k = str(t, "creatorContentType");
    if (id && k && !typeOf.has(id)) typeOf.set(id, k); // tri par vues : le type principal d'abord
  }
  const out = new Map<string, { row: AnalyticsRecord; type: string | null }>();
  for (const r of rows) {
    const id = str(r, "video");
    if (id) out.set(id, { row: r, type: typeOf.get(id) ?? null });
  }
  return out;
}

// ───────────────────────── Points d'entrée ─────────────────────────

export interface ListOptions {
  channel?: string;
  format?: "short" | "long" | "live";
  /** Vidéos mises en ligne depuis N jours. */
  days?: number;
  limit?: number;
  sort?: "recent" | "views" | "retention";
}

/** Dernières vidéos avec leurs chiffres DEPUIS LEUR PUBLICATION. */
export async function listVideoStats(opts: ListOptions = {}): Promise<VideoList> {
  const acc = await resolveChannelAccess(opts.channel);
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const sinceMs = Date.now() - days * 86_400_000;

  const uploads = (await getRecentUploads(acc.token.channelId, 200, acc.at)).filter((v) => {
    // Privée et jamais vue = programmée ou brouillon : rien à mesurer.
    if (v.privacyStatus === "private" && v.views === 0) return false;
    const t = Date.parse(v.publishedAt);
    return Number.isFinite(t) && t >= sinceMs;
  });
  if (uploads.length === 0) return { channel: acc.name, dataUntil: await dataUntil(acc), ctrDays: null, videos: [] };

  const start = uploads.map((v) => pacificDay(new Date(v.publishedAt))).sort()[0];
  const ids = uploads.map((v) => v.id);
  const [entries, until, rc] = await Promise.all([
    withCache(`stats-list:v1:${acc.token.channelId}:${start}:${ids.length}:${ids[0]}`, CACHE_MS, async () => [...(await metricsFor(acc, ids, start)).entries()]),
    dataUntil(acc),
    reach(acc),
  ]);
  const m = new Map(entries);

  let videos = uploads.map((v) => buildStats(v, m.get(v.id)?.row, m.get(v.id)?.type ?? null, rc));
  if (opts.format) videos = videos.filter((v) => v.format === opts.format);
  if (opts.sort === "views") videos.sort((a, b) => b.viewsNow - a.viewsNow);
  else if (opts.sort === "retention") videos.sort((a, b) => (b.avgViewPct ?? -1) - (a.avgViewPct ?? -1));
  else videos.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return { channel: acc.name, dataUntil: until, ctrDays: rc?.days ?? null, videos: videos.slice(0, limit) };
}

/** Une vidéo : chiffres depuis la publication, jour par jour et à âge égal. */
export async function getVideoDetail(input: string): Promise<VideoDetail> {
  const { video, acc } = await resolveVideo(input);
  const start = pacificDay(new Date(video.publishedAt));
  const [m, dayRows, until, rc] = await Promise.all([
    metricsFor(acc, [video.id], start),
    queryAnalytics(acc.at, {
      startDate: start,
      endDate: pacificDay(new Date()),
      filters: `video==${video.id}`,
      dimensions: "day",
      metrics: "views",
      sort: "day",
    }),
    dataUntil(acc),
    reach(acc),
  ]);
  const daily = until ? dailySeries(dayRows, start, until) : [];
  const hit = m.get(video.id);
  return {
    channel: acc.name,
    dataUntil: until,
    ctrDays: rc?.days ?? null,
    video: buildStats(video, hit?.row, hit?.type ?? null, rc),
    viewsAtAge: viewsAtAges(daily),
    daily,
  };
}

const SUBSCRIBED: Record<Viewers, string> = {
  all: "",
  subscribers: ";subscribedStatus==SUBSCRIBED",
  non_subscribers: ";subscribedStatus==UNSUBSCRIBED",
};

/** Courbe de rétention (100 points) d'une vidéo, depuis sa publication. */
export async function getRetention(input: string, viewers: Viewers = "all"): Promise<RetentionReport> {
  const { video, acc } = await resolveVideo(input);
  const start = pacificDay(new Date(video.publishedAt));
  const base = { startDate: start, endDate: pacificDay(new Date()) };
  const [curveRows, typeRows] = await Promise.all([
    withCache(`stats-curve:v1:${video.id}:${viewers}`, CACHE_MS, async () => {
      const rows = await queryAnalytics(acc.at, {
        ...base,
        dimensions: "elapsedVideoTimeRatio",
        metrics: "audienceWatchRatio,relativeRetentionPerformance",
        filters: `video==${video.id}${SUBSCRIBED[viewers]}`,
      });
      return rows;
    }),
    queryAnalytics(acc.at, {
      ...base,
      dimensions: "video,creatorContentType",
      metrics: "views",
      filters: `video==${video.id}`,
      sort: "-views",
      maxResults: "5",
    }).catch(() => [] as AnalyticsRecord[]),
  ]);
  const names = Object.keys(curveRows[0] ?? {});
  const points = parseCurve({
    columnHeaders: names.map((name) => ({ name })),
    rows: curveRows.map((r) => names.map((n) => r[n])),
  });
  if (points.length === 0) {
    throw new StatsError(`Pas encore de courbe pour « ${video.title} » : YouTube la publie après 2 à 3 jours, et seulement avec assez de vues.`);
  }
  const format = statsFormat(str(typeRows[0], "creatorContentType"), video.durationSec);
  return {
    channel: acc.name,
    id: video.id,
    title: video.title,
    format,
    durationSec: video.durationSec,
    viewers,
    resolutionSec: Math.round(video.durationSec) / 100,
    checkpoints: checkpoints(points, video.durationSec, format === "short" || video.durationSec <= 180),
    ...curveMoves(points, video.durationSec),
    points,
  };
}

/** Chaînes dont les statistiques sont lisibles. */
export async function connectedChannels(): Promise<{ name: string; title: string | null; main: boolean }[]> {
  return (await listTokens()).map((t, i) => ({ name: channelName(t), title: t.channelTitle ?? null, main: i === 0 }));
}
