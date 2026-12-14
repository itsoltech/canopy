import { ui } from "@canopy/contracts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";

type GitAction =
  | { action: "get" | "generate" }
  | { action: "rotate" | "delete" | "check"; revision: string }
  | { action: "probe"; url: string }
  | { action: "save"; revision: string; url: string; branch: string; fingerprint: string };

export async function poolGit(projectId: string, input: GitAction, signal?: AbortSignal) {
  const result = await requestJson("POST", "/api/workers/pools/git", { projectId, ...input }, 40_000, signal);
  const settings = decode(ui.PoolGitSettingsSchema, result);

  if (settings.projectId !== projectId) throw new HttpError(409, "The project changed. Reopen the SSH settings.");

  if ((input.action === "check" || input.action === "save") && (!settings.head || !settings.checkoutRevision)) {
    throw new HttpError(409, "Canopy couldn’t confirm the commit. Check access again.");
  }

  return settings;
}

// The owner RPC returns actionable, public messages for invalid SSH settings.
export function gitError(cause: unknown, title: string) {
  if (cause instanceof HttpError && cause.status === 409) return { title: cause.message, detail: "" };

  return { title, detail: cause instanceof Error ? cause.message : "" };
}
