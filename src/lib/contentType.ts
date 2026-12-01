// Normalisation de la dimension `creatorContentType` de l'API Analytics.
// PUR & testable (aucun I/O).
//
// ⚠️ La doc Google annonce SHORTS / VIDEO_ON_DEMAND / LIVE_STREAM / STORY,
// mais l'API renvoie en réalité du camelCase : shorts / videoOnDemand /
// liveStream (constaté le 01/12/2026 sur la chaîne Pokemoha). On accepte les
// deux formes plutôt que de parier sur l'une d'elles.

/** Réduit une valeur de creatorContentType à une clé stable, sans casse ni
 *  séparateur : "shorts" et "SHORTS" → "SHORTS" ; "videoOnDemand" et
 *  "VIDEO_ON_DEMAND" → "VIDEOONDEMAND". */
export function normalizeContentType(raw: string): string {
  return raw.replace(/[^a-zA-Z]/g, "").toUpperCase();
}

export const CONTENT_TYPE_SHORTS = "SHORTS";
export const CONTENT_TYPE_VOD = "VIDEOONDEMAND";
