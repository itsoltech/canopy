import { useEffect, useState } from "react";
import { randomUUID } from "expo-crypto";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { PoolApproval } from "./PoolApproval";
import { SettingsGroup, SettingsRow } from "../settings/SettingsGroup";
import { currentGit, gitFailure, matchesCheckout } from "./pool-git";

interface Check {
  settings: ui.PoolGitSettings;
  commit?: { head: string; revision: string; requestId: string };
  error?: string;
}

export function PoolGitReview({
  settings,
  busy,
  pool,
  host,
  failure,
  onRetry,
  onSubmit,
}: {
  settings: ui.PoolGitSettings;
  busy: boolean;
  pool: ui.WorkerPool;
  host?: string;
  failure?: { requestId: string; message: string };
  onRetry: () => void;
  onSubmit: (revision: string, requestId: string, gitHead: string) => Promise<void>;
}) {
  const { client, queries } = useSession();
  const [check, setCheck] = useState<Check>();
  const current = check?.settings === settings ? check : undefined;
  const commit = current?.commit;

  useEffect(() => {
    if (!client || !currentGit(queries, settings)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { projectId, revision } = settings;

    void client.api
      .poolGit({ projectId, action: "check", revision }, { signal, timeoutMs: 125_000 })
      .then((result) => {
        if (signal.aborted) return;

        if (result.revision !== revision || !matchesCheckout(result, settings)) throw new Error("Checkout changed");
        setCheck({
          settings,
          commit: { head: result.head, revision: result.checkoutRevision, requestId: randomUUID() },
        });
      })
      .catch((cause) => {
        if (!signal.aborted) setCheck({ settings, error: gitFailure("check", cause) });
      });

    return () => controller.abort();
  }, [client, queries, settings]);

  return (
    <>
      <SettingsGroup
        title="SSH clone"
        actions={<Button title="Check again" disabled={busy || !current} onPress={onRetry} />}
      >
        <SettingsRow title="Git repository" description={settings.url} />
        <SettingsRow title="Branch" description={settings.branch} />
        <SettingsRow title="Pinned commit" description={commit?.head}>
          {!current && <Notice>Checking the saved branch…</Notice>}
          {current?.error && <Notice error>{current.error}</Notice>}
        </SettingsRow>
        {pool.runSetup && <ProjectSetup />}
      </SettingsGroup>
      {commit && (
        <>
          <Notice>
            The clone excludes local changes and unpushed commits. The private deploy key stays on the gateway. Canopy
            doesn’t push results automatically or scan clones for secrets. Check the commit before cloning.
          </Notice>
          <PoolApproval
            key={commit.requestId}
            pool={pool}
            host={host}
            scope="clone"
            busy={busy}
            failure={failure}
            requestId={commit.requestId}
            onSubmit={() => {
              if (currentGit(queries, settings)) void onSubmit(commit.revision, commit.requestId, commit.head);
            }}
          />
        </>
      )}
    </>
  );
}

export function ProjectSetup() {
  return (
    <SettingsRow
      title="Project setup"
      description="The worker runs the setup script from its image on the project copy."
    />
  );
}
