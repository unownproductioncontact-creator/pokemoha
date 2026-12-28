import { NextResponse, type NextRequest } from "next/server";
import { StatsError, listVideoStats } from "@/lib/videoStatsService";
import { buildDemoVideoList } from "@/lib/demoData";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Dernières vidéos avec leurs chiffres depuis la publication (page Rétention). */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const f = sp.get("format");
  const format = f === "short" || f === "long" || f === "live" ? f : undefined;
  if (sp.get("demo") === "1") return NextResponse.json({ status: "ok", ...buildDemoVideoList(format) });
  try {
    const data = await listVideoStats({
      channel: sp.get("channel") ?? undefined,
      format,
      days: Number(sp.get("days")) || undefined,
      limit: Number(sp.get("limit")) || undefined,
    });
    return NextResponse.json({ status: "ok", ...data });
  } catch (e) {
    if (!(e instanceof StatsError)) console.error("[video-stats]", e);
    return NextResponse.json({ status: "error", message: e instanceof StatsError ? e.message : "YouTube n'a pas répondu, réessaie." });
  }
}
