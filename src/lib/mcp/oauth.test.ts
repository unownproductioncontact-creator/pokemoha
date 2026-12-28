import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { authorizationServerMetadata, bearerToken, buildRedirect, protectedResourceMetadata, redirectDestination, splitToken, verifyPkceS256 } from "./oauthCore.ts";

// Stockage isolé : jamais le .cache/ réel du projet, jamais Neon.
delete process.env.DATABASE_URL;
process.env.VERCEL = "1";
process.env.TMPDIR = mkdtempSync(path.join(os.tmpdir(), "mcp-oauth-"));
const store = await import("./oauthStore.ts");

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const CB = "https://claude.ai/api/mcp/auth_callback";

async function grant() {
  const client = await store.registerClient({ name: "Claude", redirectUris: [CB], authMethod: "none" });
  assert.ok(client);
  const code = await store.createAuthorizationCode({ clientId: client.id, redirectUri: CB, codeChallenge: CHALLENGE });
  const ex = { code, clientId: client.id, redirectUri: CB, codeVerifier: VERIFIER };
  return { client, ex };
}

test("PKCE : accepte le bon verifier, refuse le reste", () => {
  assert.equal(verifyPkceS256(VERIFIER, CHALLENGE), true);
  assert.equal(verifyPkceS256(VERIFIER.slice(0, -1) + "x", CHALLENGE), false);
  assert.equal(verifyPkceS256("court", CHALLENGE), false);
});

test("adresses de retour : claude.ai, claude.com et ce Mac seulement", () => {
  assert.deepEqual(redirectDestination(CB), { kind: "site", host: "claude.ai" });
  assert.deepEqual(redirectDestination("http://127.0.0.1:33418/callback"), { kind: "loopback" });
  for (const u of ["https://evil.example/cb", "https://claude.ai.evil.example/cb", "https://claude.ai@evil.example/cb", "https://claude.ai:8443/cb", "http://claude.ai/cb", "javascript:alert(1)", "https://claude.ai/cb#x"])
    assert.equal(redirectDestination(u), null, u);
  assert.equal(new URL(buildRedirect(`${CB}?x=1`, { code: "a", state: undefined })).search, "?x=1&code=a");
});

test("métadonnées et en-tête Bearer", () => {
  const i = "https://pokemoha.vercel.app";
  assert.equal(authorizationServerMetadata(i).token_endpoint, `${i}/api/oauth/mcp/token`);
  assert.equal(protectedResourceMetadata(i).resource, `${i}/api/mcp`);
  assert.equal(bearerToken("Bearer a.b"), "a.b");
  assert.equal(bearerToken("Basic a"), null);
  assert.equal(splitToken("../../etc.passwd"), null);
});

test("parcours complet : code → jeton → rotation → révocation", async () => {
  const { client, ex } = await grant();
  const t = await store.exchangeAuthorizationCode(ex);
  assert.ok("access_token" in t);
  assert.equal((await store.authenticateAccessToken(t.access_token))?.clientId, client.id);
  // Le jeton de rafraîchissement n'ouvre pas l'accès, et l'inverse non plus.
  assert.equal(await store.authenticateAccessToken(t.refresh_token), null);
  assert.ok("error" in (await store.refreshAccessToken({ refreshToken: t.access_token, clientId: client.id })));
  assert.ok("error" in (await store.refreshAccessToken({ refreshToken: t.refresh_token, clientId: "autre-client-inconnu" })));

  const r = await store.refreshAccessToken({ refreshToken: t.refresh_token, clientId: client.id });
  assert.ok("access_token" in r);
  assert.equal(await store.authenticateAccessToken(t.access_token), null);
  // Ancien jeton rejoué : refusé, sans couper l'accès en cours.
  assert.ok("error" in (await store.refreshAccessToken({ refreshToken: t.refresh_token, clientId: client.id })));
  assert.ok(await store.authenticateAccessToken(r.access_token));

  const [g] = await store.listGrants();
  assert.equal(await store.revokeGrant(g.id), true);
  assert.equal(await store.authenticateAccessToken(r.access_token), null);
  assert.equal(await store.revokeGrant(g.id), false);
});

test("un code ne sert qu'une fois, et le rejouer coupe l'accès", async () => {
  const { ex } = await grant();
  const t = await store.exchangeAuthorizationCode(ex);
  assert.ok("access_token" in t);
  assert.ok("error" in (await store.exchangeAuthorizationCode(ex)));
  assert.equal(await store.authenticateAccessToken(t.access_token), null);
});

test("code échangé deux fois en même temps : jamais deux accès", async () => {
  const { ex } = await grant();
  const res = await Promise.all([store.exchangeAuthorizationCode(ex), store.exchangeAuthorizationCode(ex)]);
  assert.ok(res.filter((r) => "access_token" in r).length <= 1);
});

test("mauvais client, mauvaise adresse, mauvais PKCE : refusés", async () => {
  const { ex } = await grant();
  for (const bad of [{ clientId: "un-autre-client-id" }, { redirectUri: "https://claude.com/cb" }, { codeVerifier: "a".repeat(43) }, { code: ex.code.slice(0, -2) + "zz" }])
    assert.ok("error" in (await store.exchangeAuthorizationCode({ ...ex, ...bad })));
  assert.ok("access_token" in (await store.exchangeAuthorizationCode(ex)));
});

test("ménage : un client de plus d'un jour sans accès disparaît, les autres restent", async () => {
  const { client: idle } = await grant();
  const { client: used, ex } = await grant();
  await store.exchangeAuthorizationCode(ex);
  await store.purge(Date.now() + 2 * 86_400_000);
  assert.equal(await store.findClient(idle.id), null);
  assert.ok(await store.findClient(used.id));
});
