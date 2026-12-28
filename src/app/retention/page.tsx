"use client";

import { useEffect, useMemo, useState } from "react";
import { useResource } from "@/components/useResource";
import { RetentionChart } from "@/components/RetentionChart";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { DemoBanner, ErrorBlock, LoadingBlock } from "@/components/StateBlock";
import { cn } from "@/lib/cn";
import { formatInt } from "@/lib/format";
import { formatTimestamp } from "@/lib/retentionCore";
import type { RetentionReport, VideoList, VideoStats, Viewers } from "@/lib/videoStatsService";

type Reply<T> = ({ status: "ok" } & T) | { status: "error"; message: string };

const FORMATS = [
  { id: "long", label: "Vidéos longues" },
  { id: "short", label: "Shorts" },
] as const;
const PERIODS = [30, 90, 365];
const VIEWERS: { id: Viewers; label: string }[] = [
  { id: "all", label: "Tous" },
  { id: "subscribers", label: "Abonnés" },
  { id: "non_subscribers", label: "Non-abonnés" },
];

const dash = "—";
const n = (x: number | null) => (x === null ? dash : formatInt(x));
const p = (x: number | null) => (x === null ? dash : `${x.toFixed(1).replace(".", ",")} %`);
const day = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

function Choice<T extends string | number>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={cn("rounded-md px-2.5 py-1 text-sm font-medium", o.id === value ? "bg-brand text-brand-ink" : "text-muted hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

function Detail({ video, demo }: { video: VideoStats; demo: boolean }) {
  const [viewers, setViewers] = useState<Viewers>("all");
  const { data, error, loading, reload } = useResource<Reply<RetentionReport>>(
    `/api/retention?video=${video.id}&viewers=${viewers}${demo ? "&demo=1" : ""}`,
  );
  return (
    <Card className="p-4">
      <h2 className="font-semibold">{video.title}</h2>
      <p className="mt-0.5 text-xs text-muted">
        {day(video.publishedAt)} · {formatTimestamp(video.durationSec)} ·{" "}
        <a href={video.url} target="_blank" rel="noreferrer" className="text-brand hover:underline">
          Voir sur YouTube
        </a>
      </p>
      <div className="my-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label="Vues maintenant" value={n(video.viewsNow)} />
        <Fact label="Durée moyenne regardée" value={video.avgViewSec === null ? dash : formatTimestamp(video.avgViewSec)} />
        <Fact label="% regardé" value={p(video.avgViewPct)} />
        <Fact
          label="Abonnés gagnés"
          value={video.subscribersGained === null ? dash : `${n(video.subscribersGained)}${video.subscribersLost ? ` (−${n(video.subscribersLost)})` : ""}`}
        />
      </div>
      <Choice label="Spectateurs" value={viewers} options={VIEWERS} onChange={setViewers} />
      <div className="mt-3">
        {loading ? (
          <LoadingBlock />
        ) : error || !data ? (
          <ErrorBlock onRetry={reload} />
        ) : data.status === "error" ? (
          <EmptyState title="Courbe indisponible">{data.message}</EmptyState>
        ) : (
          <>
            <RetentionChart points={data.points} durationSec={data.durationSec} />
            <p className="mt-1 text-xs text-muted">
              {`Chaque point couvre ${data.resolutionSec.toFixed(1).replace(".", ",")}\u00a0s de vidéo et compte tous ceux qui en ont vu un bout. Au-dessus de 100\u00a0%, le passage est revu.`}
            </p>
            <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2 2xl:grid-cols-3">
              <div>
                <h3 className="mb-1.5 font-medium">Encore présents</h3>
                <ul className="space-y-1">
                  {data.checkpoints
                    .filter((c) => c.watchPct !== null)
                    .map((c) => (
                      <li key={c.label} className="flex justify-between gap-2">
                        <span className="text-muted">
                          {c.label}
                          {c.measuredAtSec !== null && Math.abs(c.measuredAtSec - c.second) >= 5
                            ? ` (mesuré à ${formatTimestamp(c.measuredAtSec)})`
                            : ""}
                        </span>
                        <span className="tabular-nums">{p(c.watchPct)}</span>
                      </li>
                    ))}
                </ul>
              </div>
              <div>
                <h3 className="mb-1.5 font-medium">Plus gros départs</h3>
                {data.drops.length === 0 ? (
                  <p className="text-muted">Aucun départ marqué.</p>
                ) : (
                  <ul className="space-y-1">
                    {data.drops.map((m) => (
                      <li key={m.from} className="flex justify-between gap-2">
                        <span className="text-muted">
                          {m.from} → {m.to}
                        </span>
                        <span className="tabular-nums">−{p(m.value)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-1.5 text-xs text-muted">Part des gens présents à ce moment-là qui s&apos;en vont.</p>
              </div>
              <div>
                <h3 className="mb-1.5 font-medium">Passages revus</h3>
                {data.replays.length === 0 ? (
                  <p className="text-muted">Aucun.</p>
                ) : (
                  <ul className="space-y-1">
                    {data.replays.map((m) => (
                      <li key={m.from} className="flex justify-between gap-2">
                        <span className="text-muted">
                          {m.from} → {m.to}
                        </span>
                        <span className="tabular-nums">+{m.value.toFixed(1).replace(".", ",")} pts</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <details className="mt-4">
              <summary className="cursor-pointer text-sm text-muted hover:text-ink">Voir les {data.points.length} points en tableau</summary>
              <div className="mt-2 max-h-64 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th className="py-1 font-medium">Jusqu&apos;à</th>
                      <th className="py-1 text-right font-medium">Encore présents</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {data.points.map((x) => (
                      <tr key={x.ratio} className="border-t border-line">
                        <td className="py-1">{formatTimestamp(x.ratio * data.durationSec)}</td>
                        <td className="py-1 text-right">{p(x.watch * 100)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </div>
    </Card>
  );
}

export default function RetentionPage() {
  const [demo, setDemo] = useState(false);
  const [format, setFormat] = useState<"long" | "short">("long");
  const [days, setDays] = useState(90);
  const [picked, setPicked] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setDemo(new URLSearchParams(window.location.search).get("demo") === "1");
    setReady(true);
  }, []);
  const { data, error, loading, reload } = useResource<Reply<VideoList>>(
    ready ? `/api/video-stats?format=${format}&days=${days}&limit=100${demo ? "&demo=1" : ""}` : null,
  );
  const videos = useMemo(() => (data?.status === "ok" ? data.videos : []), [data]);
  const current = videos.find((v) => v.id === picked) ?? videos[0];

  return (
    <>
      <PageHeader
        title="Rétention"
        subtitle="Vidéo par vidéo : combien de temps les gens restent, et à quel moment ils partent. Chiffres depuis la publication."
        actions={demo ? <Badge tone="accent">Démo</Badge> : undefined}
      />
      {demo && <DemoBanner />}
      <div className="mb-4 flex flex-wrap gap-2">
        <Choice label="Format" value={format} options={[...FORMATS]} onChange={(f) => { setFormat(f); setPicked(null); }} />
        <Choice label="Période" value={days} options={PERIODS.map((d) => ({ id: d, label: d === 365 ? "1 an" : `${d} jours` }))} onChange={setDays} />
      </div>

      {loading ? (
        <LoadingBlock label="Lecture de YouTube Analytics…" />
      ) : error || !data ? (
        <ErrorBlock onRetry={reload} />
      ) : data.status === "error" ? (
        <ErrorBlock message={data.message} onRetry={reload} />
      ) : !current ? (
        <EmptyState title="Aucune vidéo sur cette période">Choisis une période plus longue.</EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card className="overflow-hidden">
            <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
              {videos.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-pressed={v.id === current.id}
                    onClick={() => setPicked(v.id)}
                    className={cn("w-full px-3 py-2.5 text-left text-sm hover:bg-elevated", v.id === current.id && "bg-elevated")}
                  >
                    <span className="line-clamp-2 font-medium">{v.title}</span>
                    <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                      <span>{day(v.publishedAt)}</span>
                      <span>{n(v.viewsNow)} vues</span>
                      <span>{v.avgViewPct === null ? "% regardé à venir" : `${p(v.avgViewPct)} regardé`}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Detail key={current.id} video={current} demo={demo} />
        </div>
      )}
      {data?.status === "ok" && data.dataUntil && (
        <p className="mt-3 text-xs text-muted">
          YouTube Analytics est à jour jusqu&apos;au {new Date(`${data.dataUntil}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}. Le nombre de vues, lui, est en direct.
        </p>
      )}
    </>
  );
}
