import { useState } from "react";
import type { ui } from "@canopy/contracts";
import type { MobileComposerState } from "../drafts/store";
import type { ModelChoice, ModelSection } from "../models/catalog";
import { mainRoles, ROLE_CHOICE_OFF, useProjectAgentRoles } from "./roles";
import { roleAgent } from "./role-agent";

/**
 * The role a new thread starts as (docs/ui-api.md, "Role agentów"). Choosing one sets the model and effort it names
 * in the draft; changing them afterwards applies to this thread only, and resetting goes back to the role's. A role
 * whose model this worker cannot settle asks you to choose one. Roles come from the checkout or the earlier
 * worktree the thread will use; an older gateway offers none.
 */
export function useNewThreadRole({
  enabled,
  workspace,
  worktreeId,
  online,
  persistent,
  sections,
  selected,
  effort,
  serviceTier,
}: {
  /** Project agent roles are on for this project (Settings); off, nothing is read or offered. */
  enabled: boolean;
  workspace: { readonly id: string } | undefined;
  worktreeId: string;
  online: boolean;
  persistent: MobileComposerState | undefined;
  sections: readonly ModelSection[];
  selected: ModelChoice | undefined;
  effort: string;
  serviceTier: string;
}) {
  const scope = enabled && workspace ? { workspaceId: workspace.id, worktreeId } : undefined;
  const read = useProjectAgentRoles(scope, online);
  // A model or effort you chose after the role settles its preset's warning (on this screen).
  const [chosen, setChosen] = useState("");
  const roles = mainRoles(read.data?.roles ?? []);
  const value = persistent?.choices.agentRole ?? "";
  const role = roles.find((r) => r.slug === value);
  const agent = role && roleAgent(role, sections, selected);

  // A model or effort you picked after the role, or one that differs from the role's, is this thread's own.
  const deliberate = Boolean(value) && chosen.startsWith(`${value}|`);

  const differs =
    agent?.kind === "option" &&
    (agent.choice.key !== selected?.key || Boolean(agent.effort && agent.effort !== effort));

  const overridden = deliberate || differs;

  const preset =
    agent?.kind === "choose"
      ? agent.detail
      : agent?.kind === "missing"
        ? `${agent.detail} Choose a model for this thread.`
        : agent?.kind === "option" && !differs && agent.effortProblem
          ? `${agent.effortProblem} ${agent.choice.efforts.length ? "Choose an effort" : "Choose another model"} for this thread.`
          : undefined;

  const confirmed = chosen === `${value}|${selected?.key ?? ""}`;

  // A model with reasoning levels needs a concrete one: an empty effort would re-apply the role's, which it lacks.
  // A model without levels starts with none and ignores the role's effort.
  const noEffort =
    role?.effort && !effort && selected?.efforts.length && !selected.efforts.includes(role.effort)
      ? `${selected.name} does not support ${role.effort} effort. Choose an effort for this thread.`
      : undefined;

  // What fixes the problem from the composer: an effort the model offers, or another model.
  const fix =
    !role || role.launchError
      ? undefined
      : noEffort ||
          (agent?.kind === "option" && agent.effortProblem && agent.choice.efforts.length && !confirmed && !differs)
        ? ("effort" as const)
        : preset && !confirmed
          ? ("model" as const)
          : undefined;

  // Roles turned off after one was chosen: the gateway would refuse it, so "No role" comes first.
  const problem = !enabled
    ? value
      ? ROLE_CHOICE_OFF
      : undefined
    : role
      ? role.launchError || noEffort || (preset && !confirmed ? preset : undefined)
      : value && read.loaded && read.data
        ? `This workspace has no “${value}” role. Choose another role.`
        : undefined;

  /** Picks a role; true when its model needs your choice. */
  function choose(next: ui.ProjectAgentRole | undefined): boolean {
    if (!persistent) return false;
    setChosen("");

    if (!next) {
      // "No role" drops only the role: the model chosen here stays.
      persistent.setChoices({ agentRole: "" });

      return false;
    }

    const picked = roleAgent(next, sections, selected);

    if (picked.kind !== "option") {
      persistent.setChoices({ agentRole: next.slug });

      return picked.kind === "missing" || picked.kind === "choose";
    }

    const { choice } = picked;
    const sameAgent = choice.provider === selected?.provider && choice.profileId === selected.profileId;

    persistent.setChoices({
      agentRole: next.slug,
      provider: choice.provider,
      providerProfileId: choice.profileId,
      model: choice.model,
      effort: picked.effort,
      serviceTier:
        sameAgent && (serviceTier === "default" || choice.serviceTiers.includes(serviceTier)) ? serviceTier : "",
    });

    return false;
  }

  return {
    /** Roles are on for this project. */
    enabled,
    /** Where the roles are read from: the workspace, or the earlier worktree the thread will use. */
    scope,
    /** Roles of the checkout that can start a thread (none on an older gateway). */
    roles,
    /** The chosen slug ("" = no role); it may name a role the checkout no longer has. */
    value,
    role,
    /** What CreateThread gets: an older gateway, which lists no roles, gets none. */
    requested: enabled && read.data ? value : "",
    /** The model or effort differs from the chosen role's. */
    overridden,
    /** A preset this worker cannot honour, shown before the thread starts until you choose yourself. */
    problem,
    /** Send stays off: never start on a model or effort the role did not ask for and you did not choose. */
    blocks: Boolean(problem),
    /** Which composer choice settles the problem. */
    fix,
    loading: read.loading && !read.loaded,
    error: read.error,
    choose,
    reset: () => {
      if (role) choose(role);
    },
    /** A model or effort you chose for this thread. */
    confirm: (key: string) => setChosen(`${value}|${key}`),
  };
}

export type NewThreadRole = ReturnType<typeof useNewThreadRole>;
