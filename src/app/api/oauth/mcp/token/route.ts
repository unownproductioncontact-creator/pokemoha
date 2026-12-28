import { clientAuthenticated, exchangeAuthorizationCode, findClient, refreshAccessToken } from "@/lib/mcp/oauthStore";
import { jsonResponse, preflight, readTextLimited } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

/** Point de jeton OAuth : authorization_code (+ PKCE S256) et refresh_token (rotation). */
export async function POST(req: Request) {
  const text = await readTextLimited(req, 16 * 1024);
  if (text === null) return jsonResponse({ error: "invalid_request" }, 400);
  const form = new URLSearchParams(text);

  let clientId = form.get("client_id");
  let clientSecret = form.get("client_secret");
  const basic = req.headers.get("authorization")?.match(/^Basic\s+(.+)$/i);
  if (basic) {
    const decoded = Buffer.from(basic[1], "base64").toString("utf8");
    const sep = decoded.indexOf(":");
    try {
      if (sep > 0) {
        clientId = decodeURIComponent(decoded.slice(0, sep));
        clientSecret = decodeURIComponent(decoded.slice(sep + 1));
      }
    } catch {
      return jsonResponse({ error: "invalid_client" }, 401);
    }
  }
  const client = clientId ? await findClient(clientId) : null;
  if (!client || !clientAuthenticated(client, clientSecret)) return jsonResponse({ error: "invalid_client" }, 401);

  const grantType = form.get("grant_type");
  if (grantType === "authorization_code") {
    const code = form.get("code");
    const redirectUri = form.get("redirect_uri");
    const codeVerifier = form.get("code_verifier");
    if (!code || !redirectUri || !codeVerifier) {
      return jsonResponse({ error: "invalid_request", error_description: "code, redirect_uri et code_verifier requis." }, 400);
    }
    const r = await exchangeAuthorizationCode({ code, clientId: client.id, redirectUri, codeVerifier });
    return jsonResponse(r, "error" in r ? 400 : 200);
  }
  if (grantType === "refresh_token") {
    const refreshToken = form.get("refresh_token");
    if (!refreshToken) return jsonResponse({ error: "invalid_request", error_description: "refresh_token requis." }, 400);
    const r = await refreshAccessToken({ refreshToken, clientId: client.id });
    return jsonResponse(r, "error" in r ? 400 : 200);
  }
  return jsonResponse({ error: "unsupported_grant_type" }, 400);
}
export function OPTIONS() {
  return preflight();
}
