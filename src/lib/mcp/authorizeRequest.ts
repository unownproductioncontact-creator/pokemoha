// Validation d'une demande d'autorisation, partagée par la page de consentement et
// par la route qui la traite : les champs cachés du formulaire ne font jamais foi.

import { findClient } from "./oauthStore";
import { redirectDestination, type RedirectDestination } from "./oauthCore";

export const AUTHORIZE_KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state"] as const;
export type AuthorizeParams = Partial<Record<(typeof AUTHORIZE_KEYS)[number], string>>;

export type AuthorizeValidation =
  | { ok: true; clientId: string; clientName: string; redirectUri: string; destination: RedirectDestination; codeChallenge: string; state?: string }
  /** Client ou adresse non fiables : on affiche l'erreur, on ne redirige JAMAIS. */
  | { ok: false; fatal: string }
  /** Adresse fiable mais demande mal formée : retour au client avec l'erreur. */
  | { ok: false; redirectUri: string; state?: string; redirectError: string };

export async function validateAuthorizeRequest(p: AuthorizeParams): Promise<AuthorizeValidation> {
  const client = p.client_id ? await findClient(p.client_id) : null;
  if (!client) return { ok: false, fatal: "Application inconnue. Supprime puis ajoute à nouveau le connecteur dans Claude." };
  if (!p.redirect_uri || !client.redirectUris.includes(p.redirect_uri)) return { ok: false, fatal: "Adresse de retour non autorisée pour cette application." };
  const destination = redirectDestination(p.redirect_uri);
  if (!destination) return { ok: false, fatal: "Cette application enverrait l'accès à un site non autorisé." };
  const back = { redirectUri: p.redirect_uri, state: p.state };
  if (p.response_type !== "code") return { ok: false, ...back, redirectError: "unsupported_response_type" };
  if (!p.code_challenge || p.code_challenge_method !== "S256") return { ok: false, ...back, redirectError: "invalid_request" };
  return { ok: true, clientId: client.id, clientName: client.name, ...back, destination, codeChallenge: p.code_challenge };
}
