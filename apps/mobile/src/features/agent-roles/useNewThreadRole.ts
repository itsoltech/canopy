import { useEffect, useEffectEvent, useState } from "react";
import { Provider, type ui } from "@canopy/contracts";
import type { MobileComposerState } from "../drafts/store";
import type { ModelChoice, ModelSection } from "../models/catalog";
import { mainRoles, ROLE_CHOICE_OFF, useProjectAgentRoles } from "./roles";
import { roleAgent } from "./role-agent";

/**
 * The role a new thread starts as (docs/ui-api.md, "Role agentów"). Choosing one sets the model and effort it names
 * in the draft; changing them afterwards applies to this thread only, and resetting goes back to the role's. A role
 * whose model this worker cannot settle asks you to choose one. A project owns the roles for all its workspaces.
 */
export function useNewThreadRole({
  enabled,
  projectId,
  persistent,
  sections,
  selected,
  effort,
  serviceTier,
}: {
  /** Project agent roles are on for this project (Settings); off, nothing is read or offered. */
  enabled: boolean;
  projectId: string | undefined;
  persistent: MobileComposerState | undefined;
  sections: readonly ModelSection[];
  selected: ModelChoice | undefined;
  effort: string;
  serviceTier: string;
}) {
  const scope = enabled && projectId ? { projectId } : undefined;
  const read = useProjectAgentRoles(scope);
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
      ? role.launchError || noEffort || (selected && preset && !confirmed ? preset : undefined)
      : value
        ? (unchecked(read) ?? `This project has no “${value}” role. Choose another role.`)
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
      persistent.setChoices({
        agentRole: next.slug,
        ...(!selected && {
          model: undefined,
          provider: Provider.UNSPECIFIED,
          providerProfileId: "",
          effort: next.effort || undefined,
        }),
      });

      return Boolean(selected) && (picked.kind === "missing" || picked.kind === "choose");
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

  usePlacementPreset(role, agent, selected, persistent?.choices, choose);

  return {
    /** Roles are on for this project. */
    enabled,
    /** The project that owns the roles. */
    scope,
    /** Roles of the project that can start a thread (none on an older gateway). */
    roles,
    /** The chosen slug ("" = no role); it may name a role the project no longer has. */
    value,
    role,
    /** What CreateThread gets: an older gateway, which lists no roles, gets none. */
    // The slug goes with the request; the problem above keeps Send off until the role is checked.
    requested: enabled ? value : "",
    /** The project's roles were listed (an older gateway lists none). */
    listed: read.loaded && Boolean(read.data),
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
    /** Reads the project's roles again after a failure. */
    retry: () => void read.reload(),
    choose,
    reset: () => {
      if (role) choose(role);
    },
    /** A model or effort you chose for this thread. */
    confirm: (key: string) => setChosen(`${value}|${key}`),
  };
}

/** Apply a fixed role once the selected worker offers it and the draft has no model available there. */
function usePlacementPreset(
  role: ui.ProjectAgentRole | undefined,
  agent: ReturnType<typeof roleAgent> | undefined,
  selected: ModelChoice | undefined,
  draft: MobileComposerState["choices"] | undefined,
  choose: (next: ui.ProjectAgentRole) => boolean,
) {
  const reapply = useEffectEvent(() => {
    if (role) choose(role);
  });

  const modelMissing =
    draft?.provider !== selected?.provider ||
    draft?.providerProfileId !== selected?.profileId ||
    draft?.model !== selected?.model;

  const applyPreset = Boolean(
    role && (role.model || role.provider) && selected && modelMissing && agent?.kind === "option",
  );

  useEffect(() => {
    if (applyPreset) reapply();
  }, [applyPreset, role?.slug, selected?.key]);
}

export type NewThreadRole = ReturnType<typeof useNewThreadRole>;

/**
 * Why a chosen role is not among the listed ones. A restored draft never starts as an ordinary thread or on another
 * model while its role is unknown: Send waits for the list, and "No role" stays available.
 */
function unchecked(read: { loaded: boolean; error: string; data: ui.GetProjectAgentRolesResponse | null | undefined }) {
  if (read.error) return "Could not load the project's agent roles. Try again, or choose No role to send.";

  if (!read.loaded) return "Loading the project's agent roles…";

  if (!read.data) return "This gateway does not support agent roles. Choose No role to send.";

  return undefined;
}
