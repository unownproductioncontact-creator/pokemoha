// Cœur PUR du serveur d'autorisation OAuth 2.1 du connecteur Claude : secrets,
// PKCE S256 (RFC 7636), adresses de retour, métadonnées (RFC 8414 / RFC 9728).
// Repris de Social Master (en service depuis le 30/09/2026). Aucun I/O.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Portée unique : LECTURE des statistiques. */
export const MCP_SCOPE = "stats:read";
export const AUTH_CODE_TTL_S = 10 * 60;
export const ACCESS_TOKEN_TTL_S = 60 * 60;
export const REFRESH_TOKEN_TTL_S = 90 * 24 * 60 * 60;

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Empreinte stockée à la place du secret. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(codeVerifier)) return false;
  return safeEqual(createHash("sha256").update(codeVerifier).digest("base64url"), codeChallenge);
}

/** Jeton « <id>.<secret> » : l'id retrouve l'enregistrement, le secret seul fait foi. */
export function splitToken(token: string): { id: string; secret: string } | null {
  const m = token.match(/^([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{32,128})$/);
  return m ? { id: m[1], secret: m[2] } : null;
}

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const TRUSTED_REDIRECT_HOSTS = ["claude.ai", "claude.com"];

export type RedirectDestination = { kind: "loopback" } | { kind: "site"; host: string };

/** Où partirait l'accès : une application de cet ordinateur (Claude Code) ou
 *  claude.ai / claude.com. null = adresse refusée. */
export function redirectDestination(uri: string): RedirectDestination | null {
  if (uri.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.hash || url.username || url.password) return null;
  if (LOOPBACK_HOSTS.includes(url.hostname)) {
    return url.protocol === "http:" || url.protocol === "https:" ? { kind: "loopback" } : null;
  }
  if (url.protocol !== "https:" || url.port || !TRUSTED_REDIRECT_HOSTS.includes(url.hostname)) return null;
  return { kind: "site", host: url.host };
}

export function buildRedirect(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}

export function mcpResourceUrl(issuer: string): string {
  return `${issuer}/api/mcp`;
}

export function authorizationServerMetadata(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/mcp/token`,
    registration_endpoint: `${issuer}/api/oauth/mcp/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: [MCP_SCOPE],
  };
}

export function protectedResourceMetadata(issuer: string) {
  return {
    resource: mcpResourceUrl(issuer),
    authorization_servers: [issuer],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Pokemoha — statistiques YouTube",
  };
}

export function bearerToken(header: string | null): string | null {
  const m = header?.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
