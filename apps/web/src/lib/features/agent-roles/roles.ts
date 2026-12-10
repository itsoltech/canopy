import type { ui } from "@canopy/contracts";
import { findOption, type ModelOption } from "#lib/features/models/catalog.ts";
import { isProviderKey, profileIdValue, type ProviderKey } from "#lib/features/threads/providers.ts";

/**
 * What a project role means for the pickers (docs/ui-api.md, "Role agentów"). A role names a provider instance by
 * the platform's instance key (`CLAUDE:native`, `CODEX:cliproxyapi`); empty means it inherits the thread's agent.
 */

export interface RoleInstance {
  readonly provider: ProviderKey;
  /** Form value: "" is the worker's native login. */
  readonly profileId: string;
}

export function roleInstance(role: Pick<ui.ProjectAgentRole, "provider">): RoleInstance | undefined {
  const separator = role.provider.indexOf(":");
  const provider = separator < 0 ? role.provider : role.provider.slice(0, separator);

  if (!isProviderKey(provider)) return undefined;

  return { provider, profileId: profileIdValue(separator < 0 ? "" : role.provider.slice(separator + 1) || "native") };
}

/** The instance key a role stores for a picked model. */
export const roleProviderValue = (option: Pick<ModelOption, "provider" | "profileId">): string =>
  `${option.provider}:${option.profileId || "native"}`;

/**
 * What a role asks of a worker's models. A role names a provider instance, a model, an effort, any of them or none:
 * - `inherit`: none of them, the thread's agent as chosen;
 * - `option`: the model it resolves to (an effort-only role keeps the current model), with the effort when the
 *   model takes it, else `effortProblem`;
 * - `choose`: a model without an instance that several instances offer and the current one does not;
 * - `missing`: nothing here runs it.
 */
export type RoleAgent =
  | { readonly kind: "inherit" }
  | {
      readonly kind: "option";
      readonly option: ModelOption;
      readonly effort: string | undefined;
      readonly effortProblem: string | undefined;
    }
  | { readonly kind: "choose"; readonly detail: string; readonly candidates: readonly ModelOption[] }
  | { readonly kind: "missing"; readonly detail: string };

const offers = (option: ModelOption, model: string) =>
  option.model === model || option.resolvedModel === model || Boolean(option.aliases?.includes(model));

/** One option per instance that offers the model, current instance first. */
function modelCandidates(options: readonly ModelOption[], model: string): ModelOption[] {
  const byInstance = new Map<string, ModelOption>();

  for (const option of options) {
    const instance = `${option.provider}:${option.profileId}`;

    if (offers(option, model) && (!byInstance.has(instance) || option.model === model))
      byInstance.set(instance, option);
  }

  return [...byInstance.values()];
}

function withEffort(role: Pick<ui.ProjectAgentRole, "effort">, option: ModelOption): RoleAgent {
  const supported = !role.effort || option.efforts.some((e) => e.id === role.effort);

  return {
    kind: "option",
    option,
    effort: role.effort && supported ? role.effort : undefined,
    effortProblem: supported ? undefined : `${option.name} does not support ${role.effort} effort.`,
  };
}

/**
 * The model a role picks among a worker's options. `current` is the model chosen now: a role without an instance
 * resolves its model on that instance first, like the gateway does when it starts the thread.
 */
export function roleAgent(
  role: Pick<ui.ProjectAgentRole, "provider" | "model" | "effort">,
  options: readonly ModelOption[],
  current?: ModelOption,
): RoleAgent {
  if (!role.provider && !role.model) return role.effort && current ? withEffort(role, current) : { kind: "inherit" };

  if (role.provider) {
    const instance = roleInstance(role);

    if (!instance) return { kind: "missing", detail: `This worker cannot run ${role.provider}.` };
    const option = findOption(options, instance.provider, instance.profileId, role.model);

    if (!option)
      return {
        kind: "missing",
        detail: role.model
          ? `${role.model} is not available on this worker.`
          : "The role's provider is not available on this worker.",
      };

    return withEffort(role, option);
  }

  const onCurrent = current && findOption(options, current.provider, current.profileId, role.model);

  if (onCurrent) return withEffort(role, onCurrent);
  const candidates = modelCandidates(options, role.model);

  if (candidates.length === 1) return withEffort(role, candidates[0]!);

  if (candidates.length > 1)
    return {
      kind: "choose",
      detail: `Several instances offer ${role.model}. Choose one in the model picker.`,
      candidates,
    };

  return { kind: "missing", detail: `${role.model} is not available on this worker.` };
}

/** A role's name: its display name, else its slug. */
export const roleName = (role: Pick<ui.ProjectAgentRole, "name" | "slug">): string => role.name || role.slug;

/** A slug's readable form ("code-reviewer" → "Code reviewer"): what a thread stored when it started in the role. */
export function slugName(slug: string): string {
  const words = slug.replaceAll(/[-_]+/g, " ").trim();

  return words ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
}

/** Where a role can be used: starting a thread, delegated by the main agent, or both. */
export function roleUse(role: Pick<ui.ProjectAgentRole, "mainAgent" | "subagent">): string {
  if (role.mainAgent && role.subagent) return "Threads and subagents";

  if (role.mainAgent) return "Threads";

  return role.subagent ? "Subagents" : "Turned off";
}

export function slugFrom(name: string): string {
  return name
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 64)
    .replace(/-+$/, "");
}

/** The agent a role runs on, in a few words ("Opus 5.5 · High"), or why it cannot run here. */
export function roleAgentSummary(
  role: Pick<ui.ProjectAgentRole, "model" | "effort">,
  agent: RoleAgent,
  effortName: (id: string) => string,
): string {
  if (agent.kind === "inherit")
    return [`Thread's model`, role.effort && effortName(role.effort)].filter(Boolean).join(" · ");

  if (agent.kind === "choose") return [role.model, role.effort && effortName(role.effort)].filter(Boolean).join(" · ");

  if (agent.kind === "missing") return agent.detail;

  if (!role.model) return [`Thread's model`, agent.effort && effortName(agent.effort)].filter(Boolean).join(" · ");

  return (
    agent.effortProblem ?? [agent.option.name, agent.effort && effortName(agent.effort)].filter(Boolean).join(" · ")
  );
}
