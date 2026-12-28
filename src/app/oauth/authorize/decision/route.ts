import type { NextRequest } from "next/server";
import { hasDashboardSession } from "@/lib/dashboardAuth";
import { buildRedirect } from "@/lib/mcp/oauthCore";
import { createAuthorizationCode } from "@/lib/mcp/oauthStore";
import { AUTHORIZE_KEYS, validateAuthorizeRequest, type AuthorizeParams } from "@/lib/mcp/authorizeRequest";
import { issuerOf } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

const text = (message: string, status: number) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const to = (url: string) => new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store" } });

/** « Autoriser » / « Refuser ». Session ET origine revérifiées ici : un autre site ne
 *  doit pas pouvoir envoyer ce formulaire à la place de l'utilisateur. */
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== issuerOf(req)) return text("Demande refusée : elle ne vient pas de cette page.", 403);
  if (!(await hasDashboardSession(req))) return text("Session expirée : recharge la page précédente et reconnecte-toi.", 401);

  const form = await req.formData();
  const params: AuthorizeParams = {};
  for (const k of AUTHORIZE_KEYS) {
    const v = form.get(k);
    if (typeof v === "string" && v) params[k] = v;
  }
  const v = await validateAuthorizeRequest(params);
  if (!v.ok) return "fatal" in v ? text(v.fatal, 400) : to(buildRedirect(v.redirectUri, { error: v.redirectError, state: v.state }));
  if (form.get("decision") !== "allow") return to(buildRedirect(v.redirectUri, { error: "access_denied", state: v.state }));
  const code = await createAuthorizationCode({ clientId: v.clientId, redirectUri: v.redirectUri, codeChallenge: v.codeChallenge });
  return to(buildRedirect(v.redirectUri, { code, state: v.state }));
}
