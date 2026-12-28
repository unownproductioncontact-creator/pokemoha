import { redirect } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { buildRedirect } from "@/lib/mcp/oauthCore";
import { AUTHORIZE_KEYS, validateAuthorizeRequest, type AuthorizeParams } from "@/lib/mcp/authorizeRequest";

export const dynamic = "force-dynamic";

/** Consentement du connecteur Claude. Protégée par le mot de passe de l'app (proxy). */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params: AuthorizeParams = {};
  for (const k of AUTHORIZE_KEYS) {
    const v = raw[k];
    if (typeof v === "string") params[k] = v;
  }
  const v = await validateAuthorizeRequest(params);
  if (!v.ok && !("fatal" in v)) redirect(buildRedirect(v.redirectUri, { error: v.redirectError, state: v.state }));

  if (!v.ok)
    return (
      <>
        <PageHeader title="Autorisation impossible" />
        <Card className="max-w-lg p-4 text-sm">{v.fatal}</Card>
      </>
    );

  return (
    <>
      <PageHeader title={`Autoriser « ${v.clientName} » ?`} subtitle="Cette application pourra lire tes statistiques YouTube." />
      <Card className="max-w-lg space-y-4 p-4 text-sm">
        <div className="rounded-lg border border-line bg-elevated px-3 py-2.5">
          <p className="text-xs text-muted">L&apos;accès sera envoyé à</p>
          <p className="font-semibold break-all">
            {v.destination.kind === "loopback" ? "une application de cet ordinateur" : v.destination.host}
          </p>
        </div>
        <ul className="list-disc space-y-1 pl-5">
          <li>Lire les vues, la rétention, les abonnés gagnés et le taux de clic de tes vidéos</li>
          <li>Aucune modification : ni vidéo, ni titre, ni réglage</li>
        </ul>
        <p className="text-xs text-muted">
          N&apos;autorise que si tu viens de lancer toi-même cette connexion. Tu peux couper l&apos;accès à tout moment dans Paramètres.
        </p>
        <form method="post" action="/oauth/authorize/decision" className="flex gap-2">
          {AUTHORIZE_KEYS.map((k) => (params[k] ? <input key={k} type="hidden" name={k} value={params[k]} /> : null))}
          <button name="decision" value="deny" className="flex-1 rounded-lg border border-line px-3 py-2 font-medium hover:bg-elevated">
            Refuser
          </button>
          <button name="decision" value="allow" className="flex-1 rounded-lg bg-brand px-3 py-2 font-medium text-brand-ink hover:opacity-90">
            Autoriser
          </button>
        </form>
      </Card>
    </>
  );
}
