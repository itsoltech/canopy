import type { ui } from "@canopy/contracts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { accounts } from "#lib/features/github/api.ts";

/** Workers report canonical host/owner/repository identities, including for SSH remotes. */
export function hasGitHubRepository(project: ui.Project) {
  return project.workspaces.some((ws) => /^github\.com\/[^/]+\/[^/]+$/i.test(ws.gitOrigin));
}

/** Native pull requests have their own GitHub accounts, independent of agent grants. */
export function useGitHubStatus(enabled: () => boolean) {
  const capabilities = useGatewayCapabilities();
  const canCheckGitHub = $derived(enabled() && capabilities?.supportsMethod("ListGitHubAccounts") !== false);
  let github = $state<"checking" | "connected" | "none" | "error">("checking");

  $effect(() => {
    if (!canCheckGitHub) return;
    void capabilities?.clientPreferencesScope;
    let active = true;
    github = "checking";
    void accounts("").then(
      (reply) => {
        if (active) github = reply.accounts.some((a) => a.status === "connected") ? "connected" : "none";
      },
      () => {
        if (active) github = "error";
      },
    );

    return () => {
      active = false;
    };
  });

  return () => (canCheckGitHub ? github : undefined);
}
