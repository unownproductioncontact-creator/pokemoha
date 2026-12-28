import { redirectDestination } from "@/lib/mcp/oauthCore";
import { registerClient } from "@/lib/mcp/oauthStore";
import { jsonResponse, preflight, readTextLimited } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

/**
 * Enregistrement d'un client (RFC 7591), fait par Claude à l'ajout du connecteur.
 * Ouvert par nature, sans danger : cela ne donne AUCUN accès, il faut encore le mot
 * de passe et un « Autoriser » explicite. Nombre et taille bornés (oauthStore).
 */
export async function POST(req: Request) {
  const text = await readTextLimited(req, 16 * 1024);
  if (text === null) return jsonResponse({ error: "invalid_client_metadata", error_description: "Corps trop volumineux." }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) throw new Error("objet attendu");
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "invalid_client_metadata", error_description: "Corps JSON invalide." }, 400);
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (uris.length === 0 || uris.length > 10 || !uris.every((u) => redirectDestination(u))) {
    return jsonResponse({ error: "invalid_redirect_uri", error_description: "redirect_uris : claude.ai, claude.com ou une application locale." }, 400);
  }
  const client = await registerClient({
    name: typeof body.client_name === "string" ? body.client_name.trim() : "",
    redirectUris: uris,
    authMethod: typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "none",
  });
  if (!client) return jsonResponse({ error: "too_many_requests", error_description: "Trop de connexions en attente, réessayer demain." }, 429);
  return jsonResponse(
    {
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: client.authMethod,
      ...(client.secret ? { client_secret: client.secret, client_secret_expires_at: 0 } : {}),
    },
    201,
  );
}
export function OPTIONS() {
  return preflight();
}
