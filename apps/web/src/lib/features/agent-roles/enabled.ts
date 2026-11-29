import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";

/**
 * Project agent roles are off unless turned on (docs/ui-api.md, "Role agentów"): Settings → Threads holds the
 * owner's default, a project can inherit it or turn roles on or off. Absent everywhere means off. Threads that
 * already started in a role keep it; only new uses of roles follow this.
 */
export function agentRolesEnabled(user: ui.ThreadDefaults, project: ui.ThreadDefaults | undefined): boolean {
  return effectiveDefaults(user, project).agentRolesEnabled ?? false;
}

export const hasRoleMentions = (mentions: readonly Pick<Mention, "kind">[]): boolean =>
  mentions.some((mention) => mention.kind === MentionKind.AGENT_ROLE);

/** A draft written while roles were on, sent after they were turned off: the gateway would refuse its @roles. */
export const ROLE_MENTIONS_OFF = "Agent roles are off in this project. Remove the @ role mentions to send.";

/** A new-thread draft that chose a role before roles were turned off. */
export const ROLE_CHOICE_OFF = "Agent roles are off in this project. Choose No role to send.";
