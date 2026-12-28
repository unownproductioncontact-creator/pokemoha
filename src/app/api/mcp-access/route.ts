import { NextResponse, type NextRequest } from "next/server";
import { hasDashboardSession } from "@/lib/dashboardAuth";
import { listGrants, revokeGrant } from "@/lib/mcp/oauthStore";
import { issuerOf } from "@/lib/mcp/http";
import { mcpResourceUrl } from "@/lib/mcp/oauthCore";

export const dynamic = "force-dynamic";

/** Paramètres → Connecteur Claude : adresse et accès en cours. */
export async function GET(req: NextRequest) {
  return NextResponse.json({ url: mcpResourceUrl(issuerOf(req)), grants: await listGrants() });
}

/** Coupe un accès, effet immédiat. */
export async function DELETE(req: NextRequest) {
  if (!(await hasDashboardSession(req))) return NextResponse.json({ error: "Session expirée." }, { status: 401 });
  const ok = await revokeGrant(req.nextUrl.searchParams.get("id") ?? "");
  return NextResponse.json(ok ? { ok } : { error: "Accès introuvable ou déjà coupé." }, { status: ok ? 200 : 404 });
}
