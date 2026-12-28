import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken } from "@/lib/mcp/oauthCore";
import { authenticateAccessToken } from "@/lib/mcp/oauthStore";
import { buildMcpServer } from "@/lib/mcp/server";
import { CORS_HEADERS, issuerOf, jsonResponse, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Connecteur Claude (Streamable HTTP, sans état, réponses JSON). Sans jeton valide :
 * 401 + WWW-Authenticate, ce qui déclenche la connexion côté Claude (RFC 9728).
 */
export async function POST(req: Request): Promise<Response> {
  const token = bearerToken(req.headers.get("authorization"));
  const auth = token ? await authenticateAccessToken(token) : null;
  if (!auth) {
    return jsonResponse({ error: "invalid_token", error_description: "Jeton d'accès manquant, expiré ou coupé." }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${issuerOf(req)}/.well-known/oauth-protected-resource"`,
    });
  }
  const server = buildMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 64 * 1024,
  });
  await server.connect(transport);
  const res = await transport.handleRequest(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

const notAllowed = () => jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST, OPTIONS" });
export const GET = notAllowed;
export const DELETE = notAllowed;
export function OPTIONS() {
  return preflight();
}
