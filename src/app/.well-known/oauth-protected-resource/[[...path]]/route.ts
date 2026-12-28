import { protectedResourceMetadata } from "@/lib/mcp/oauthCore";
import { issuerOf, jsonResponse, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 9728 — servi aussi sous /.well-known/oauth-protected-resource/api/mcp.
export function GET(req: Request) {
  return jsonResponse(protectedResourceMetadata(issuerOf(req)));
}
export function OPTIONS() {
  return preflight();
}
