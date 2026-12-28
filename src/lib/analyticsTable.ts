// Lecture d'une réponse de l'API YouTube Analytics. PUR & testable (aucun I/O).
// Les colonnes sont TOUJOURS trouvées par leur nom, jamais par position devinée.

export interface AnalyticsTable {
  columnHeaders?: { name?: string }[];
  rows?: (string | number | null)[][];
}

export type AnalyticsRecord = Record<string, string | number | null>;

/** Transforme le tableau en objets { colonne: valeur }. */
export function toRecords(t: AnalyticsTable): AnalyticsRecord[] {
  const names = (t.columnHeaders ?? []).map((h) => h.name ?? "");
  return (t.rows ?? []).map((row) => {
    const o: AnalyticsRecord = {};
    names.forEach((n, i) => {
      if (n) o[n] = row[i] ?? null;
    });
    return o;
  });
}

/** Nombre, ou null si la métrique est absente (jamais 0 inventé). */
export function num(r: AnalyticsRecord | undefined, name: string): number | null {
  const v = r?.[name];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function str(r: AnalyticsRecord | undefined, name: string): string | null {
  const v = r?.[name];
  return typeof v === "string" ? v : null;
}
