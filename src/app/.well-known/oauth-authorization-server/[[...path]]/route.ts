import { authorizationServerMetadata } from "@/lib/mcp/oauthCore";
import { issuerOf, jsonResponse, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 8414 — découverte du serveur d'autorisation du connecteur Claude.
export function GET(req: Request) {
  return jsonResponse(authorizationServerMetadata(issuerOf(req)));
}
export function OPTIONS() {
  return preflight();
}
