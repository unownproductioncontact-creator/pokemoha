// Persistance du serveur d'autorisation du connecteur Claude, dans kvStore.
// Les secrets sont stockés HACHÉS. Les opérations sensibles (code à usage unique,
// rotation du jeton) passent par kvCompareAndSwap : deux demandes simultanées,
// même sur deux instances, ne peuvent pas réussir toutes les deux.

import { kvCompareAndSwap, kvDelete, kvEntries, kvGet, kvSet } from "../kvStore.ts";
import {
  ACCESS_TOKEN_TTL_S,
  AUTH_CODE_TTL_S,
  MCP_SCOPE,
  REFRESH_TOKEN_TTL_S,
  randomToken,
  safeEqual,
  sha256Hex,
  splitToken,
  verifyPkceS256,
} from "./oauthCore.ts";

const CLIENT = "state:mcp-client:";
const CODE = "state:mcp-code:";
const GRANT = "state:mcp-grant:";
const DAY_MS = 86_400_000;
/** Une panne de lecture ne doit jamais passer pour « aucun accès » (le ménage supprimerait tout). */
const STRICT = { strict: true } as const;
/** Enregistrer un client est ouvert à tous : on borne ce qu'un curieux peut stocker. */
const MAX_CLIENTS = 200;

export interface McpClient {
  id: string;
  name: string;
  redirectUris: string[];
  authMethod: "none" | "client_secret_post" | "client_secret_basic";
  secretHash: string | null;
  createdAt: number;
}
interface CodeRecord {
  id: string;
  hash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  expiresAt: number;
  usedAt: number | null;
}
interface GrantRecord {
  id: string;
  clientId: string;
  clientName: string;
  accessHash: string;
  refreshHash: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  createdAt: number;
  refreshedAt: number;
}

export type OAuthError = { error: string; error_description?: string };
export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

async function read<T>(key: string): Promise<{ raw: string; value: T } | null> {
  const raw = await kvGet(key);
  return raw === null ? null : { raw, value: JSON.parse(raw) as T };
}
async function write(key: string, value: unknown): Promise<void> {
  if (!(await kvSet(key, JSON.stringify(value)))) throw new Error("Stockage indisponible — réessaie.");
}

// ───────────── Clients ─────────────

/** null = trop d'enregistrements en cours. */
export async function registerClient(input: {
  name: string;
  redirectUris: string[];
  authMethod: string;
}): Promise<(McpClient & { secret?: string }) | null> {
  await purge();
  if ((await kvEntries(CLIENT, STRICT)).length >= MAX_CLIENTS) return null;
  const authMethod =
    input.authMethod === "client_secret_post" || input.authMethod === "client_secret_basic" ? input.authMethod : "none";
  const secret = authMethod === "none" ? undefined : randomToken(32);
  const client: McpClient = {
    id: randomToken(16),
    name: input.name.slice(0, 100) || "Client MCP",
    redirectUris: input.redirectUris,
    authMethod,
    secretHash: secret ? sha256Hex(secret) : null,
    createdAt: Date.now(),
  };
  await write(CLIENT + client.id, client);
  return { ...client, secret };
}

export async function findClient(id: string): Promise<McpClient | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null;
  return (await read<McpClient>(CLIENT + id))?.value ?? null;
}

export function clientAuthenticated(client: McpClient, secret: string | null): boolean {
  if (client.authMethod === "none") return true;
  return Boolean(client.secretHash && secret && safeEqual(sha256Hex(secret), client.secretHash));
}

// ───────────── Codes ─────────────

export async function createAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const id = randomToken(16);
  const secret = randomToken(32);
  const record: CodeRecord = {
    id,
    hash: sha256Hex(secret),
    ...input,
    expiresAt: Date.now() + AUTH_CODE_TTL_S * 1000,
    usedAt: null,
  };
  await write(CODE + id, record);
  return `${id}.${secret}`;
}

function newPair(grantId: string) {
  const access = randomToken(32);
  const refresh = randomToken(48);
  const now = Date.now();
  return {
    hashes: {
      accessHash: sha256Hex(access),
      refreshHash: sha256Hex(refresh),
      accessExpiresAt: now + ACCESS_TOKEN_TTL_S * 1000,
      refreshExpiresAt: now + REFRESH_TOKEN_TTL_S * 1000,
      refreshedAt: now,
    },
    response: {
      access_token: `${grantId}.${access}`,
      token_type: "Bearer" as const,
      expires_in: ACCESS_TOKEN_TTL_S,
      refresh_token: `${grantId}.${refresh}`,
      scope: MCP_SCOPE,
    },
  };
}

/** Code présenté deux fois : on ne sait pas qui l'a eu → l'accès issu de ce code est coupé. */
async function codeReused(id: string): Promise<OAuthError> {
  await kvDelete(GRANT + id);
  return { error: "invalid_grant", error_description: "Code déjà utilisé." };
}

export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResponse | OAuthError> {
  const bad = (error_description: string): OAuthError => ({ error: "invalid_grant", error_description });
  const parts = splitToken(input.code);
  const found = parts && (await read<CodeRecord>(CODE + parts.id));
  if (!parts || !found || !safeEqual(sha256Hex(parts.secret), found.value.hash) || found.value.expiresAt < Date.now()) {
    return bad("Code d'autorisation invalide ou expiré.");
  }
  const rec = found.value;
  if (rec.usedAt) return codeReused(rec.id);
  if (rec.clientId !== input.clientId || rec.redirectUri !== input.redirectUri) return bad("Code émis pour une autre application.");
  if (!verifyPkceS256(input.codeVerifier, rec.codeChallenge)) return bad("Vérification PKCE échouée.");
  const client = await findClient(rec.clientId);
  if (!client) return bad("Application inconnue.");
  if (!(await kvCompareAndSwap(CODE + rec.id, found.raw, JSON.stringify({ ...rec, usedAt: Date.now() })))) return codeReused(rec.id);
  const pair = newPair(rec.id);
  const grant: GrantRecord = { id: rec.id, clientId: client.id, clientName: client.name, createdAt: Date.now(), ...pair.hashes };
  await write(GRANT + grant.id, grant);
  return pair.response;
}

// ───────────── Accès ─────────────

/** Rotation : l'ancien jeton devient aussitôt inutilisable. Le présenter à nouveau est
 *  refusé SANS couper l'accès (plusieurs sessions d'un même Mac le partagent). */
export async function refreshAccessToken(input: { refreshToken: string; clientId: string }): Promise<TokenResponse | OAuthError> {
  const bad: OAuthError = { error: "invalid_grant", error_description: "Jeton de rafraîchissement invalide, expiré ou révoqué." };
  const parts = splitToken(input.refreshToken);
  const found = parts && (await read<GrantRecord>(GRANT + parts.id));
  if (!parts || !found) return bad;
  const g = found.value;
  if (!safeEqual(sha256Hex(parts.secret), g.refreshHash) || g.refreshExpiresAt < Date.now() || g.clientId !== input.clientId) return bad;
  const pair = newPair(g.id);
  const next: GrantRecord = { ...g, ...pair.hashes };
  return (await kvCompareAndSwap(GRANT + g.id, found.raw, JSON.stringify(next))) ? pair.response : bad;
}

export async function authenticateAccessToken(token: string): Promise<{ grantId: string; clientId: string; expiresAt: number } | null> {
  const parts = splitToken(token);
  const found = parts && (await read<GrantRecord>(GRANT + parts.id));
  if (!parts || !found) return null;
  const g = found.value;
  if (!safeEqual(sha256Hex(parts.secret), g.accessHash) || g.accessExpiresAt < Date.now()) return null;
  return { grantId: g.id, clientId: g.clientId, expiresAt: g.accessExpiresAt };
}

export async function listGrants(): Promise<{ id: string; clientName: string; createdAt: number; refreshedAt: number }[]> {
  return (await kvEntries(GRANT, STRICT))
    .map((e) => JSON.parse(e.value) as GrantRecord)
    .filter((g) => g.refreshExpiresAt > Date.now())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(({ id, clientName, createdAt, refreshedAt }) => ({ id, clientName, createdAt, refreshedAt }));
}

export async function revokeGrant(id: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id) || (await kvGet(GRANT + id)) === null) return false;
  await kvDelete(GRANT + id);
  return (await kvGet(GRANT + id)) === null;
}

/** Ménage : codes périmés, accès expirés, clients de plus d'un jour sans accès. */
export async function purge(now = Date.now()): Promise<void> {
  const [codes, grants, clients] = await Promise.all([kvEntries(CODE, STRICT), kvEntries(GRANT, STRICT), kvEntries(CLIENT, STRICT)]);
  const live = new Set<string>();
  const dead: string[] = [];
  for (const e of grants) {
    const g = JSON.parse(e.value) as GrantRecord;
    if (g.refreshExpiresAt < now) dead.push(e.key);
    else live.add(g.clientId);
  }
  for (const e of codes) if ((JSON.parse(e.value) as CodeRecord).expiresAt < now - DAY_MS) dead.push(e.key);
  for (const e of clients) {
    const c = JSON.parse(e.value) as McpClient;
    if (c.createdAt < now - DAY_MS && !live.has(c.id)) dead.push(e.key);
  }
  await Promise.all(dead.map((k) => kvDelete(k)));
}
