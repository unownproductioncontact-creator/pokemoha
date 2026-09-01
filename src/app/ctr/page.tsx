"use client";

import { useEffect, useState } from "react";
import { useCtr } from "@/components/dataHooks";
import { PageHeader, Card, Badge, DataBadge } from "@/components/ui";
import {
  CredentialsNotice,
  LoadingBlock,
  ErrorBlock,
  DemoBanner,
} from "@/components/StateBlock";
import { formatCompact, formatPercent } from "@/lib/format";
import type { LabeledMetric, CtrFormatBlock } from "@/lib/types";

const SUBTITLE =
  "CTR & rétention RÉELS de tes chaînes (OAuth). Métriques d'une chaîne tierce = privées, donc indisponibles.";

function Metric({ label, m }: { label: string; m?: LabeledMetric }) {
  const val = m?.value;
  const display =
    m?.unit === "%" && val != null
      ? formatPercent(val, 1)
      : val != null
        ? formatCompact(val)
        : "—";
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted">
          {label}
        </span>
        <DataBadge status={m?.status ?? "unavailable"} />
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">
        {display}
        {m?.unit && m.unit !== "%" && val != null ? (
          <span className="ml-1 text-sm text-muted">{m.unit}</span>
        ) : null}
      </div>
      {m?.source && <div className="mt-1 text-xs text-muted">{m.source}</div>}
      {m?.note && <div className="mt-1.5 text-xs text-muted">{m.note}</div>}
    </Card>
  );
}

export default function CtrPage() {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("demo") === "1")
      setDemo(true);
  }, []);
  const { loading, data, reload } = useCtr(demo);

  const header = (
    <PageHeader
      title="CTR"
      subtitle={SUBTITLE}
      actions={data?.demo ? <Badge tone="accent">Démo</Badge> : undefined}
    />
  );

  if (loading)
    return (
      <>
        {header}
        <LoadingBlock />
      </>
    );
  if (!data)
    return (
      <>
        {header}
        <ErrorBlock onRetry={reload} />
      </>
    );
  if (data.status === "no-credentials")
    return (
      <>
        {header}
        <CredentialsNotice message={data.message} />
      </>
    );
  if (data.status === "error")
    return (
      <>
        {header}
        <ErrorBlock message={data.message} onRetry={reload} />
      </>
    );

  const fmtBlocks: { title: string; hint: string; b?: CtrFormatBlock }[] = [
    {
      title: "Vidéos longues",
      hint: "CTR en général plus élevé (miniature + titre choisis), rétention plus basse.",
      b: data.longs,
    },
    {
      title: "Shorts",
      hint: "Servis en flux : CTR plus bas par nature, rétention beaucoup plus haute.",
      b: data.shorts,
    },
  ];

  return (
    <>
      {header}
      {data.demo && <DemoBanner />}

      {/* Par format D'ABORD : les comparer entre eux n'a pas de sens, mais les
          lire séparément est le seul usage correct (principe non négociable). */}
      {fmtBlocks.map(({ title, hint, b }) => (
        <section key={title} className="mb-6">
          <h2 className="font-semibold">{title}</h2>
          <p className="mb-3 mt-0.5 text-xs text-muted">{hint}</p>
          {b ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="CTR (impressions → clics)" m={b.ctr} />
              <Metric label="Rétention moyenne" m={b.retention} />
              <Metric label="Watch time (28 j)" m={b.watchTimeMin} />
              <Metric label="Vues (28 j)" m={b.views28} />
            </div>
          ) : (
            <Card className="p-4 text-sm text-muted">
              Ventilation par format indisponible pour l&apos;instant.
            </Card>
          )}
        </section>
      ))}

      <details className="mb-4">
        <summary className="cursor-pointer text-sm text-muted hover:text-ink">
          Voir le total tous formats confondus
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="CTR (impressions → clics)" m={data.ctr} />
          <Metric label="Rétention moyenne" m={data.retention} />
          <Metric label="Watch time (28 j)" m={data.watchTimeMin} />
          <Metric label="Vues (28 j)" m={data.views28} />
        </div>
        <p className="mt-2 text-xs text-muted">
          Ces totaux mélangent Shorts et vidéos longues : utiles comme tendance,
          jamais comme repère de performance d&apos;un format.
        </p>
      </details>

      {data.unattributedNote && (
        <Card className="mb-3 p-4 text-xs text-muted">⚠️ {data.unattributedNote}</Card>
      )}

      <Card className="p-4 text-sm text-muted">
        <strong className="text-ink">Concurrents :</strong> le CTR et la
        rétention d&apos;une chaîne tierce sont privés →{" "}
        <Badge tone="muted">indisponible</Badge>. Aucune valeur n&apos;est
        inventée ni estimée à leur place (§0).
      </Card>
    </>
  );
}
