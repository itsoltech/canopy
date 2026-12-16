import type { bots } from "@canopy/contracts";
import { useKnownBot } from "../../state/bot-list";
import { useOverview } from "../../state/overview";
import { Notice } from "../../ui/components";
import { isProfile } from "./fields";

export const revokeLoginEffect =
  "Revoking access blocks future use through Canopy. It doesn’t sign you out of the website.";

function BrowserWorker({ id }: { id: string }) {
  const { workers } = useOverview();
  const worker = workers.find((item) => item.id === id && !item.nodeId);

  return <Notice>Worker · {worker?.name || id}</Notice>;
}

export function BrowserConsent({ request }: { request: bots.VaultRequest }) {
  const bot = useKnownBot(request.botId);
  const workerId = !bot?.nodeId && bot?.configuration?.workerId;

  if (isProfile(request.operation))
    return (
      <>
        {workerId && <BrowserWorker id={workerId} />}
        <Notice>
          This bot can fill the listed fields on this site for tasks you request. Only allow this on a worker you trust.
        </Notice>
        <Notice>
          Canopy sends these details to the browser on that worker. You review and submit the form yourself. You handle
          payments.
        </Notice>
        <Notice>Access lasts until you revoke it in Bot details → Manage vault.</Notice>
      </>
    );

  return (
    <>
      {workerId && <BrowserWorker id={workerId} />}
      <Notice>
        This bot can sign in to this site on its worker for tasks you request. It can reuse the same session until it
        expires or you revoke access.
      </Notice>
      <Notice>
        Allow sign-in only on a worker you trust. Canopy doesn’t send your username or password to AI models.
      </Notice>
      <Notice>You handle CAPTCHAs, two-factor authentication and payments.</Notice>
      <Notice>Revoke access in Bot details → Manage vault. {revokeLoginEffect}</Notice>
    </>
  );
}

export function BrowserGrant({ grant }: { grant: bots.VaultGrant }) {
  const profile = isProfile(grant.operation);

  if (!grant.browserWorkerId)
    return (
      <Notice>
        {profile ? "This older permission doesn’t allow form filling." : "This older permission doesn’t allow sign-in."}{" "}
        Revoke it in Manage vault, then approve a new request.
      </Notice>
    );

  return (
    <>
      <Notice>
        {profile
          ? "The bot can fill these fields. You review and submit the form."
          : "Sign-in allowed for tasks you request"}
      </Notice>
      <BrowserWorker id={grant.browserWorkerId} />
    </>
  );
}
