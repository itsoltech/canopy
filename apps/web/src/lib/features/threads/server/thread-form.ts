import { fail } from "@sveltejs/kit";
import { AdvisorConfigSchema, PermissionMode, Provider, ui, type AdvisorConfig } from "@canopy/contracts";
import { hasComposerContent } from "@canopy/domain/composer-drafts";
import { supportsAdvisor } from "@canopy/domain/harnesses";
import { mentionsFromWire } from "#lib/features/mentions/wire.ts";
import { isProviderKey, providerKeyOf } from "../providers.ts";
import { isPermissionModeName } from "../labels.ts";
import { create, fromJsonString } from "@bufbuild/protobuf";
import { createHash } from "node:crypto";
import { normalizeSandboxProfile, sandboxProfileIdentity } from "@canopy/domain/sandbox-profiles";

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

const WORKSPACE_MODES = ["CHECKOUT", "NEW_WORKTREE", "EXISTING_WORKTREE"] as const;

const isWorkspaceModeName = (value: string): value is (typeof WORKSPACE_MODES)[number] =>
  WORKSPACE_MODES.some((mode) => mode === value);

/** The draft's advisor: absent = inherit the defaults; an empty model = explicitly off. */
function draftAdvisor(advisor: AdvisorConfig | undefined): AdvisorConfig | undefined | "unsupported" {
  if (!advisor) return undefined;

  if (!advisor.model) return create(AdvisorConfigSchema);

  return supportsAdvisor(advisor.provider) ? advisor : "unsupported";
}

/**
 * Parses the same fields for form actions and background thread creation jobs.
 * - Main thread: `projectId`, `workspaceId` and `provider` come from the form; the gateway checks that
 *   the workspace's worker offers the provider and profile.
 * - Side thread: pass the parent; project, workspace and provider come from the parent (GetThread), so a
 *   fork keeps the provider its history is written in.
 */
export function parseThreadForm(form: FormData, action: string, target: { projectId: string } | { parent: ui.Thread }) {
  const parent = "parent" in target ? target.parent : undefined;
  const projectId = parent?.projectId ?? ("projectId" in target ? target.projectId : "");
  const workspaceId = parent?.workspaceId ?? text(form, "workspaceId");

  if (!projectId) return fail(400, { action, error: "Choose a project" });

  if (!workspaceId) return fail(400, { action, error: "Choose a worker" });
  const mode = text(form, "permissionMode") || "ASK";

  if (!isPermissionModeName(mode)) return fail(400, { action, error: "Unknown permission mode" });
  const requested = text(form, "provider");
  const provider = parent ? providerKeyOf(parent.provider) : isProviderKey(requested) ? requested : undefined;

  if (!provider) return fail(400, { action, error: "Choose an available agent." });
  const profileId = parent?.providerProfileId ?? text(form, "profileId");
  // Browser form encoding expands LF to CRLF. Inline ranges in JSON still index the editor's LF text.
  const message = String(form.get("message") ?? "").replaceAll("\r\n", "\n");
  const initialMessage = message.trimStart().startsWith("!") ? message.trimEnd() : message.trim();

  const voice = form.get("startMode") === "voice";
  const hasMessage = Boolean(initialMessage || form.has("attachmentId"));

  if (!voice && !hasMessage)
    return fail(400, { action, error: parent ? "Tell the side thread what to do" : "Tell the agent what to do" });

  if (voice && (parent || provider !== "CODEX" || hasMessage))
    return fail(400, { action, error: "Start voice mode in an empty Codex thread." });
  const workspaceMode = text(form, "workspaceMode") || "CHECKOUT";

  if (!isWorkspaceModeName(workspaceMode)) return fail(400, { action, error: "Unknown workspace" });
  let initialMentions;
  let content: ui.ComposerDraftContent;
  let draftRevision: bigint;

  try {
    initialMentions = mentionsFromWire(form.get("mentions"));
    content = fromJsonString(ui.ComposerDraftContentSchema, text(form, "composerContent") || "{}");
    const revision = text(form, "draftRevision") || "0";

    if (!/^\d{1,20}$/.test(revision))
      return fail(400, { action, error: "Could not read this draft. Reload the page, then retry." });
    draftRevision = BigInt(revision);

    if (draftRevision > 18_446_744_073_709_551_615n)
      return fail(400, { action, error: "Could not read this draft. Reload the page, then retry." });
  } catch {
    return fail(400, { action, error: "The message's mentions could not be read" });
  }

  if (voice && (initialMentions.length || hasComposerContent(content)))
    return fail(400, { action, error: "Clear the draft before starting voice mode." });

  const sandboxProfileId = text(form, "sandboxProfileId");
  const profile = content.sandboxProfile;
  let sandboxProfileDigest = "";

  if (profile || sandboxProfileId) {
    if (!profile || profile.id !== sandboxProfileId || mode !== "FULL_AUTO")
      return fail(400, { action, error: "The sandbox profile changed. Select it again before sending." });

    try {
      sandboxProfileDigest = createHash("sha256")
        .update(sandboxProfileIdentity(normalizeSandboxProfile(profile)))
        .digest("hex");
    } catch {
      return fail(400, { action, error: "The sandbox profile could not be read. Select it again before sending." });
    }
  }

  // A side thread keeps its parent's advisor; only the new-thread composer chooses one.
  const advisor = parent ? undefined : draftAdvisor(content.advisor);

  if (advisor === "unsupported")
    return fail(400, { action, error: "This advisor is not available. Choose another one." });

  return create(ui.CreateThreadRequestSchema, {
    advisor,
    projectId,
    workspaceId,
    title: text(form, "title"),
    provider: Provider[provider],
    providerProfileId: profileId,
    model: text(form, "model"),
    effort: text(form, "effort"),
    serviceTier: text(form, "serviceTier"),
    permissionMode: PermissionMode[mode],
    sandboxProfileId,
    sandboxProfileDigest,
    agentRole: text(form, "agentRole"),
    initialMessage,
    playfulMode: form.get("playfulMode") === "true",
    initialQuotes: content.quotes,
    draftId: text(form, "draftId"),
    draftRevision,
    parentThreadId: parent?.id ?? "",
    fork: Boolean(parent) && form.get("fork") === "on",
    clientRequestId: text(form, "clientRequestId") || crypto.randomUUID(),
    initialAttachmentIds: form.getAll("attachmentId").map(String).filter(Boolean),
    initialMentions,
    // Side threads work in their parent's directory (and worktree).
    ...(!parent && {
      workspaceMode: ui.WorkspaceMode[workspaceMode],
      baseRef: text(form, "baseRef"),
      worktreeId: text(form, "worktreeId"),
    }),
  });
}
