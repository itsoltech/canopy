import { Provider, type ui } from "@canopy/contracts";
import { isProviderKey } from "@canopy/ui/providers";
import { findChoice, profileValue, type ModelChoice, type ModelSection } from "../models/catalog";

/** The role's instance by the platform key (`CLAUDE:native`, `CODEX:cliproxyapi`); undefined for an unknown harness. */
export function roleInstance(role: Pick<ui.ProjectAgentRole, "provider">) {
  const separator = role.provider.indexOf(":");
  const key = separator < 0 ? role.provider : role.provider.slice(0, separator);

  if (!isProviderKey(key)) return undefined;

  return { provider: Provider[key], profileId: profileValue(separator < 0 ? "" : role.provider.slice(separator + 1)) };
}

/**
 * What a role asks of a worker's models (as on the web). A role names an instance, a model, an effort, any of them
 * or none:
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
      readonly choice: ModelChoice;
      readonly effort: string;
      readonly effortProblem: string | undefined;
    }
  | { readonly kind: "choose"; readonly detail: string; readonly candidates: readonly ModelChoice[] }
  | { readonly kind: "missing"; readonly detail: string };

function withEffort(role: Pick<ui.ProjectAgentRole, "effort">, choice: ModelChoice): RoleAgent {
  const supported = !role.effort || choice.efforts.includes(role.effort);

  return {
    kind: "option",
    choice,
    effort: supported ? role.effort : "",
    effortProblem: supported ? undefined : `${choice.name} does not support ${role.effort} effort.`,
  };
}

/**
 * The model a role picks among the worker's offered models. `current` is the model chosen now: a role without an
 * instance (a plugin's `model: sonnet`) resolves its model on that instance first, like the gateway does when it
 * starts the thread, else on the one instance that offers it.
 */
export function roleAgent(
  role: Pick<ui.ProjectAgentRole, "provider" | "model" | "effort">,
  sections: readonly ModelSection[],
  current?: ModelChoice,
): RoleAgent {
  if (!role.provider && !role.model) return role.effort && current ? withEffort(role, current) : { kind: "inherit" };

  if (role.provider) {
    const instance = roleInstance(role);

    if (!instance) return { kind: "missing", detail: `This worker cannot run ${role.provider}.` };
    const section = sections.find((s) => s.provider === instance.provider && s.profileId === instance.profileId);
    const choice = findChoice(section, role.model);

    if (!choice)
      return {
        kind: "missing",
        detail: role.model
          ? `${role.model} is not available on this worker.`
          : "The role's provider is not available on this worker.",
      };

    return withEffort(role, choice);
  }

  const own = sections.find((s) => s.provider === current?.provider && s.profileId === current.profileId);
  const onCurrent = own && findChoice(own, role.model);

  if (onCurrent) return withEffort(role, onCurrent);
  const candidates = sections.flatMap((s) => findChoice(s, role.model) ?? []);

  if (candidates.length === 1 && candidates[0]) return withEffort(role, candidates[0]);

  if (candidates.length > 1)
    return {
      kind: "choose",
      detail: `Several instances offer ${role.model}. Choose one in the model picker.`,
      candidates,
    };

  return { kind: "missing", detail: `${role.model} is not available on this worker.` };
}

/** The agent a role runs on, in a few words ("Opus 5.5 · High"), or why it cannot run here. */
export function roleAgentSummary(
  role: Pick<ui.ProjectAgentRole, "model" | "effort">,
  agent: RoleAgent,
  effortName: (id: string) => string,
): string {
  const parts = (...values: (string | undefined)[]) => values.filter(Boolean).join(" · ");

  if (agent.kind === "inherit") return parts("Thread's model", role.effort && effortName(role.effort));

  if (agent.kind === "choose") return parts(role.model, role.effort && effortName(role.effort));

  if (agent.kind === "missing") return agent.detail;

  if (!role.model) return parts("Thread's model", agent.effort && effortName(agent.effort));

  return agent.effortProblem ?? parts(agent.choice.name, agent.effort && effortName(agent.effort));
}
