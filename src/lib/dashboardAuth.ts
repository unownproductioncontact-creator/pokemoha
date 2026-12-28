// Mot de passe du tableau de bord : cookie de session signé (HMAC) et comparaisons
// à temps constant. Partagé par le proxy et par la page qui autorise le connecteur.
// Web Crypto uniquement (Node comme Edge).

export const COOKIE = 'pkm_auth';
export const SESSION_MAX_AGE_S = 60 * 24 * 3600; // 60 jours, fixe (vérifié côté serveur)
const TE = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Comparaison à temps constant de deux chaînes de MÊME longueur. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(s: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', TE.encode(s)));
}

/** Compare le mot de passe saisi au mot de passe attendu à temps constant
 *  (on compare les empreintes SHA-256 pour ne pas fuiter la longueur). */
export async function safeEqualPw(given: string, expected: string): Promise<boolean> {
  const [ga, gb] = await Promise.all([sha256Hex(given), sha256Hex(expected)]);
  return constantTimeEqual(ga, gb);
}

/**
 * Secret de signature des sessions. SESSION_SECRET (recommandé en hébergement,
 * généré une fois avec `openssl rand -hex 32`) est indépendant du mot de passe :
 * un cookie volé ne permet alors pas de retrouver DASHBOARD_PASSWORD hors-ligne.
 * À défaut, repli sur une dérivation du mot de passe (moins bien, mais la
 * session reste quand même bornée par une expiration vérifiée côté serveur).
 */
function sessionSecret(pw: string): string {
  return process.env.SESSION_SECRET || `pokemoha-fallback|${pw}`;
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    TE.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, TE.encode(payload)));
}

/** Cookie = "<issuedAt>.<signature>" — l'expiration est recalculée à CHAQUE
 *  requête à partir de issuedAt, indépendamment du maxAge (côté client) du
 *  cookie. Session non glissante : expire réellement 60 j après connexion. */
export async function makeSessionCookie(pw: string): Promise<string> {
  const issuedAt = Date.now();
  return `${issuedAt}.${await hmacHex(sessionSecret(pw), String(issuedAt))}`;
}

export async function verifySessionCookie(
  pw: string,
  cookie: string | undefined,
): Promise<boolean> {
  if (!cookie) return false;
  const dot = cookie.indexOf('.');
  if (dot < 0) return false;
  const issuedAtStr = cookie.slice(0, dot);
  const sig = cookie.slice(dot + 1);
  const issuedAt = Number(issuedAtStr);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) return false;
  if (Date.now() - issuedAt > SESSION_MAX_AGE_S * 1000) return false; // expiration serveur
  const expected = await hmacHex(sessionSecret(pw), issuedAtStr);
  return constantTimeEqual(sig, expected);
}

/**
 * Session valide ? Pour les routes qui accordent un droit (connecteur Claude) :
 * elles revérifient elles-mêmes au lieu de se reposer sur le proxy. Sans mot de
 * passe configuré, seul le développement local passe.
 */
export async function hasDashboardSession(req: {
  cookies: { get(name: string): { value: string } | undefined };
  headers: { get(name: string): string | null };
}): Promise<boolean> {
  const pw = process.env.DASHBOARD_PASSWORD ?? '';
  if (!pw) return process.env.NODE_ENV !== 'production';
  return verifySessionCookie(pw, req.cookies.get(COOKIE)?.value);
}
