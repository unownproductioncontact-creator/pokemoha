import { NextResponse, type NextRequest } from "next/server";
import { StatsError, getRetention, type Viewers } from "@/lib/videoStatsService";
import { buildDemoRetention } from "@/lib/demoData";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Courbe de rétention d'une vidéo : ?video=<lien ou id>&viewers=all|subscribers|non_subscribers */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const v = sp.get("viewers");
  const viewers: Viewers = v === "subscribers" || v === "non_subscribers" ? v : "all";
  if (sp.get("demo") === "1") return NextResponse.json({ status: "ok", ...buildDemoRetention(sp.get("video") ?? "", viewers) });
  try {
    return NextResponse.json({ status: "ok", ...(await getRetention(sp.get("video") ?? "", viewers)) });
  } catch (e) {
    if (!(e instanceof StatsError)) console.error("[retention]", e);
    return NextResponse.json({ status: "error", message: e instanceof StatsError ? e.message : "YouTube n'a pas répondu, réessaie." });
  }
}
