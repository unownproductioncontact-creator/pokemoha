"use client";

import { useState } from "react";
import { Card } from "@/components/ui";
import { useResource } from "@/components/useResource";

interface Access {
  url: string;
  grants: { id: string; clientName: string; createdAt: number; refreshedAt: number }[];
}

const when = (t: number) => new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Paramètres → adresse du connecteur Claude et accès en cours, coupables un par un. */
export function ClaudeAccessCard() {
  const { data, reload } = useResource<Access>("/api/mcp-access");
  const [message, setMessage] = useState<string | null>(null);

  async function revoke(id: string) {
    const r = await fetch(`/api/mcp-access?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    setMessage(r.ok ? "Accès coupé." : (j.error ?? "Échec, réessaie."));
    reload();
  }

  return (
    <Card className="p-4 sm:col-span-2">
      <h2 className="mb-1 font-semibold">Connecteur Claude</h2>
      <p className="text-sm text-muted">
        Permet à Claude de lire tes statistiques YouTube depuis une conversation. Lecture seule. Dans Claude : Réglages → Connecteurs → Ajouter, puis colle cette adresse.
      </p>
      <code className="mt-2 block rounded-lg border border-line bg-elevated px-3 py-2 text-sm break-all select-all">{data?.url ?? "…"}</code>
      {data && data.grants.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {data.grants.map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-3">
              <span>
                {g.clientName}
                <span className="block text-xs text-muted">
                  autorisé le {when(g.createdAt)}, utilisé vers le {when(g.refreshedAt)}
                </span>
              </span>
              <button type="button" onClick={() => revoke(g.id)} className="rounded-lg border border-line px-3 py-1.5 font-medium text-danger hover:bg-elevated">
                Couper l&apos;accès
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && <p role="status" className="mt-2 text-sm text-muted">{message}</p>}
    </Card>
  );
}
