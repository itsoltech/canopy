import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { fuzzyRank } from "@canopy/domain/mentions";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";
import { useAppearance } from "../../state/appearance";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import type { MentionOption } from "../composer/useMentionSuggestions";

/** A linked thread routes its read to the home gateway that owns its project. */
export type RoleScope = { readonly projectId: string } | { readonly threadId: string };

const ROLES_MAX_AGE_MS = 60_000;

export const rolesKey = (scope: RoleScope) =>
  `GetProjectAgentRoles:${"projectId" in scope ? `project:${scope.projectId}` : `thread:${scope.threadId}`}`;

/** The project's agent roles. A gateway without this RPC offers no roles. */
export function useProjectAgentRoles(scope: RoleScope | undefined, enabled = true) {
  const { client, active, online, queries } = useSession();

  return useSharedQuery(
    scope ? rolesKey(scope) : "GetProjectAgentRoles:",
    async (signal) => {
      if (!client || !scope) return null;

      try {
        const capabilities = await queries.read(
          "GetClientCapabilities",
          (signal) => client.api.getClientCapabilities({}, { signal }),
          ROLES_MAX_AGE_MS,
          signal,
        );

        if (!capabilities.methods.includes("DeleteProjectAgentRole")) return null;

        return await client.api.getProjectAgentRoles({ ...scope, metadataOnly: true }, { signal, timeoutMs: 25_000 });
      } catch (cause) {
        if (ConnectError.from(cause).code === Code.Unimplemented) return null;
        throw cause;
      }
    },
    Boolean(client) && active && online && enabled && Boolean(scope),
    ROLES_MAX_AGE_MS,
  );
}

/** Roles that can start a main thread, and roles the agent can hand a side task to. */
export const mainRoles = (roles: readonly ui.ProjectAgentRole[]) => roles.filter((r) => r.mainAgent);

export const subagentRoles = (roles: readonly ui.ProjectAgentRole[]) => roles.filter((r) => r.subagent);

export const roleName = (role: Pick<ui.ProjectAgentRole, "name" | "slug">) => role.name || role.slug;

/** "@" offers the roles the agent can hand a side task to; one that cannot run is left out. */
export function roleOptions(roles: readonly ui.ProjectAgentRole[], query: string): MentionOption[] {
  const offered = subagentRoles(roles).filter((r) => !r.launchError);

  return fuzzyRank(query, offered, (r) => [roleName(r), r.slug, r.description], 20).map(({ item }) => ({
    key: `role:${item.slug}`,
    mention: {
      kind: MentionKind.AGENT_ROLE,
      name: item.slug,
      label: roleName(item),
      path: "",
      source: "project",
      isDir: false,
    },
    title: roleName(item),
    detail: item.description,
    group: "Agent roles",
  }));
}

/** A slug's readable form, for a thread whose role is no longer in the project ("code-reviewer" → "Code reviewer"). */
export function slugName(slug: string): string {
  const words = slug.replaceAll(/[-_]+/g, " ").trim();

  return words ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
}

/** Project agent roles are on for a project: its setting, else yours (Settings → Threads); off by default. */
export function useAgentRolesEnabled(projectId: string | undefined) {
  const settings = useAppearance();
  const overview = useOverview();

  return (
    Boolean(projectId) &&
    overview.projects.find((project) => project.id === projectId)?.kind !== "scratch" &&
    effectiveThreadDefaults(settings.user?.threadDefaults, projectId ? settings.projectDefaults(projectId) : undefined)
      .agentRolesEnabled === true
  );
}

/**
 * Where "@" offers roles in a thread: only a main thread on a worker delegates to them, never a sandboxed one, and
 * only while its project has roles on.
 */
export function useThreadRoleScope(
  thread:
    | Pick<ui.Thread, "id" | "nodeId" | "projectId" | "runtime" | "workerId" | "parentThreadId" | "sandboxProfile">
    | undefined,
): RoleScope | undefined {
  const enabled = useAgentRolesEnabled(thread?.projectId);

  return enabled && thread?.runtime === "worker" && thread.workerId && !thread.parentThreadId && !thread.sandboxProfile
    ? thread.nodeId
      ? { threadId: thread.id }
      : { projectId: thread.projectId }
    : undefined;
}

export const hasRoleMentions = (mentions: readonly Pick<Mention, "kind">[]) =>
  mentions.some((mention) => mention.kind === MentionKind.AGENT_ROLE);

/** A draft written while roles were on, sent after they were turned off: the gateway would refuse its @roles. */
export const ROLE_MENTIONS_OFF = "Agent roles are off in this project. Remove the @ role mentions to send.";

/** A new-thread draft that chose a role before roles were turned off. */
export const ROLE_CHOICE_OFF = "Agent roles are off in this project. Choose No role to send.";
