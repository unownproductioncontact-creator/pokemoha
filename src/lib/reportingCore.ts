// Cœur PUR de la Reporting API (§5) — parsing CSV + agrégation du CTR.
// Aucun I/O : 100 % testable. Le rapport channel_reach_basic_a1 fournit
// `video_thumbnail_impressions` (impressions de miniatures) et
// `video_thumbnail_impressions_ctr` (taux de clic). Le CTR agrégé correct est
// pondéré par les impressions : Σ(imp·ctr) / Σ(imp), et NON une moyenne des taux.

/** Métadonnées minimales d'un rapport listé par l'API (le reste est ignoré). */
export interface ReportMeta {
  /** Début de la plage de DONNÉES (jour couvert). Sert de clé de dédup. */
  startTime: string;
  /** Date de GÉNÉRATION : à jour égal, on garde le rapport le plus récent. */
  createTime: string;
  downloadUrl: string;
}

/** Découpe une ligne CSV en respectant les guillemets doubles (RFC 4180 léger). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Agrégat impressions/clics d'une vidéo. */
export interface ReachAgg {
  impressions: number;
  clicks: number;
}
/** Agrégats indexés par `video_id` du rapport. */
export type ReachByVideo = Map<string, ReachAgg>;

/** Clé de repli quand la ligne n'a pas de `video_id` exploitable. */
export const UNKNOWN_VIDEO = "__unknown__";

/**
 * Parse un CSV `channel_reach_basic_a1` en agrégeant PAR VIDÉO (dimension
 * `video_id`). La Reporting API n'expose AUCUNE dimension de format : c'est en
 * repassant par l'identifiant de vidéo qu'on peut ensuite ventiler le CTR entre
 * Shorts et vidéos longues (principe non négociable « toujours séparer »).
 * Robuste à l'ordre/au nombre de colonnes : les champs sont trouvés par NOM.
 * `clicks` est reconstruit ligne à ligne (imp·ctr) → pondération exacte lors de
 * la combinaison de plusieurs jours.
 */
export function parseReachCsvByVideo(csv: string): ReachByVideo {
  const out: ReachByVideo = new Map();
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return out;

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const impIdx = header.indexOf("video_thumbnail_impressions");
  const ctrIdx = header.indexOf("video_thumbnail_impressions_ctr");
  const vidIdx = header.indexOf("video_id");
  if (impIdx < 0 || ctrIdx < 0) return out;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length <= Math.max(impIdx, ctrIdx)) continue;
    const imp = Number(cols[impIdx]);
    const ctr = Number(cols[ctrIdx]);
    if (!Number.isFinite(imp) || imp <= 0) continue;
    const id = vidIdx >= 0 ? (cols[vidIdx] ?? "").trim() : "";
    const key = id || UNKNOWN_VIDEO;
    const prev = out.get(key) ?? { impressions: 0, clicks: 0 };
    prev.impressions += imp;
    if (Number.isFinite(ctr) && ctr > 0) prev.clicks += imp * ctr;
    out.set(key, prev);
  }
  return out;
}

/** Total tous formats confondus (compatibilité + carte globale). */
export function parseReachCsv(csv: string): ReachAgg {
  let impressions = 0;
  let clicks = 0;
  for (const v of parseReachCsvByVideo(csv).values()) {
    impressions += v.impressions;
    clicks += v.clicks;
  }
  return { impressions, clicks };
}

/**
 * Sélectionne les rapports du fenêtrage : un seul par jour (le plus récemment
 * généré), triés du plus récent au plus ancien, limités à `windowDays`.
 */
export function pickReportsForWindow(
  reports: ReportMeta[],
  windowDays: number,
): ReportMeta[] {
  const latestPerDay = new Map<string, ReportMeta>();
  for (const r of reports) {
    if (!r.startTime || !r.downloadUrl) continue;
    const prev = latestPerDay.get(r.startTime);
    if (!prev || r.createTime > prev.createTime) latestPerDay.set(r.startTime, r);
  }
  return [...latestPerDay.values()]
    .sort((a, b) => (a.startTime < b.startTime ? 1 : a.startTime > b.startTime ? -1 : 0))
    .slice(0, Math.max(1, windowDays));
}

/**
 * Combine des (impressions, clics) journaliers en un CTR global pondéré.
 * `ctr` est une FRACTION (0..1) pour coller à la convention d'affichage
 * (formatPercent × 100). Normalise si la source exprimait un pourcentage.
 */
export function combineCtr(
  parts: Array<{ impressions: number; clicks: number }>,
): { impressions: number; clicks: number; ctr: number | null } {
  let impressions = 0;
  let clicks = 0;
  for (const p of parts) {
    impressions += p.impressions;
    clicks += p.clicks;
  }
  if (impressions <= 0) return { impressions: 0, clicks: 0, ctr: null };
  let ctr = clicks / impressions;
  if (ctr > 1) ctr /= 100; // garde-fou : source en % plutôt qu'en fraction
  return { impressions, clicks, ctr };
}

// ───────────────────────── Ventilation Shorts / Longues ─────────────────────────

/** Résout le format d'une vidéo. `undefined` = format inconnu (hors échantillon). */
export type FormatResolver = (videoId: string) => "short" | "long" | undefined;

export interface CtrByFormat {
  short: { impressions: number; clicks: number; ctr: number | null };
  long: { impressions: number; clicks: number; ctr: number | null };
  all: { impressions: number; clicks: number; ctr: number | null };
  /** Impressions non attribuables à un format (vidéo hors échantillon connu).
   *  Jamais rangées d'office dans un format : ce serait inventer (§0). */
  unknownImpressions: number;
}

/**
 * Ventile le CTR par format. Chaque vidéo est classée via `formatOf` (durée
 * réelle connue de l'app) ; le CTR de chaque groupe est pondéré par les
 * impressions — jamais une moyenne de taux, qui serait fausse.
 */
export function splitCtrByFormat(
  byVideo: ReachByVideo,
  formatOf: FormatResolver,
): CtrByFormat {
  const shortParts: ReachAgg[] = [];
  const longParts: ReachAgg[] = [];
  const allParts: ReachAgg[] = [];
  let unknownImpressions = 0;

  for (const [videoId, agg] of byVideo) {
    allParts.push(agg);
    const f = videoId === UNKNOWN_VIDEO ? undefined : formatOf(videoId);
    if (f === "short") shortParts.push(agg);
    else if (f === "long") longParts.push(agg);
    else unknownImpressions += agg.impressions;
  }

  return {
    short: combineCtr(shortParts),
    long: combineCtr(longParts),
    all: combineCtr(allParts),
    unknownImpressions,
  };
}
