// Protection par mot de passe (pattern masterball-dashboard), pour l'hébergement.
// DASHBOARD_PASSWORD vide (défaut local) → aucun changement, tout passe.
// Sinon : Basic Auth (boîte de dialogue du navigateur) → cookie de session
// signé HMAC avec expiration VÉRIFIÉE côté serveur (60 j, non glissante),
// comparaison à temps constant, verrou anti-bruteforce 10 essais / 15 min.
//
// Crypto via Web Crypto (crypto.subtle) — disponible EN NODE COMME EN EDGE, donc
// portable sur tout hébergeur (Render/Node, Vercel Edge ou Node, Cloudflare…).
// Le proxy est asynchrone (Web Crypto l'est).

import { NextResponse, type NextRequest } from 'next/server';
import {
  COOKIE,
  SESSION_MAX_AGE_S,
  makeSessionCookie,
  safeEqualPw,
  verifySessionCookie,
} from '@/lib/dashboardAuth';

const AUTH_MAX_FAILS = 10;
const AUTH_LOCK_MS = 15 * 60_000;

const authFails = new Map<string, { count: number; until: number }>();

export default async function proxy(req: NextRequest) {
  const pw = process.env.DASHBOARD_PASSWORD ?? '';
  if (!pw) {
    // En hébergement, un mot de passe manquant NE DOIT PAS rendre l'app
    // publique par défaut (oubli de variable d'env) : on bloque plutôt que de
    // fail-open. En local (`next dev`), rien ne change.
    if (process.env.NODE_ENV === 'production') {
      return new NextResponse(
        "DASHBOARD_PASSWORD manquant : configure cette variable dans les paramètres de ton hébergeur pour activer l'accès.",
        { status: 503 },
      );
    }
    return NextResponse.next();
  }

  // 1) Cookie de session valide (signature + expiration vérifiées côté serveur).
  if (await verifySessionCookie(pw, req.cookies.get(COOKIE)?.value)) {
    return NextResponse.next();
  }

  const ip = (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim();
  const now = Date.now();
  const f = authFails.get(ip);
  if (f && f.count >= AUTH_MAX_FAILS && now < f.until) {
    return new NextResponse('Trop de tentatives — réessaie plus tard.', {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil((f.until - now) / 1000)) },
    });
  }

  // 2) Basic Auth (le navigateur affiche sa boîte de dialogue).
  const hdr = req.headers.get('authorization') ?? '';
  if (hdr.startsWith('Basic ')) {
    let given = '';
    try {
      // atob() est dispo en Node comme en Edge (pas de Buffer, non portable Edge).
      const decoded = atob(hdr.slice(6));
      given = decoded.slice(decoded.indexOf(':') + 1);
    } catch {
      /* en-tête illisible → traité comme échec */
    }
    if (given && (await safeEqualPw(given, pw))) {
      authFails.delete(ip);
      const res = NextResponse.next();
      res.cookies.set(COOKIE, await makeSessionCookie(pw), {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.nextUrl.protocol === 'https:',
        maxAge: SESSION_MAX_AGE_S,
        path: '/',
      });
      return res;
    }
    // Échec réel (mauvais mot de passe) → compteur anti-bruteforce.
    const prev = f && now < f.until + AUTH_LOCK_MS ? f.count : 0;
    authFails.set(ip, { count: prev + 1, until: now + AUTH_LOCK_MS });
  }

  // 3) Défi Basic Auth.
  return new NextResponse('Authentification requise', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Pokemoha"' },
  });
}

export const config = {
  // Tout protéger SAUF : assets Next, favicon, keep-alive public et fichiers PWA
  // (manifest + icônes, requis pour l'installation sans session), et les points
  // d'entrée du connecteur Claude, qui exigent leur propre jeton : Claude n'a pas
  // le mot de passe. La page qui ACCORDE l'accès (/oauth/authorize) reste protégée.
  matcher: [
    '/((?!_next/|favicon\\.ico|healthz|manifest\\.webmanifest|icon$|apple-icon$|api/mcp$|api/oauth/mcp/token$|api/oauth/mcp/register$|\\.well-known/oauth-authorization-server(?:/api/mcp)?$|\\.well-known/oauth-protected-resource(?:/api/mcp)?$).*)',
  ],
};
