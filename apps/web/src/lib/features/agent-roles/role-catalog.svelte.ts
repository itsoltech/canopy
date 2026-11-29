import type { ui } from "@canopy/contracts";
import { problemOf } from "#lib/features/mentions/sources.svelte.ts";
import { listAgentRoles, roleScopeKey, type RoleScope } from "./api.ts";

export interface RoleCatalogState {
  readonly roles: readonly ui.ProjectAgentRole[];
  readonly issues: readonly ui.ProjectAgentRoleIssue[];
  /** Listed at least once for the current scope. */
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | undefined;
}

const empty: RoleCatalogState = { roles: [], issues: [], loaded: false, loading: false, error: undefined };

/**
 * The roles of one checkout for a component (call during its initialisation): listed when the scope changes and
 * shared with the tab's other readers of that checkout. No scope (no worker yet): no roles.
 */
export function useAgentRoles(scope: () => RoleScope | undefined) {
  let state = $state.raw<RoleCatalogState>(empty);
  let current = "";

  async function load(refresh = false) {
    const target = scope();

    if (!target) {
      current = "";
      state = empty;

      return;
    }

    const key = roleScopeKey(target);
    const changed = key !== current;
    current = key;
    state = { ...(changed ? empty : state), loading: true, error: undefined };

    try {
      const response = await listAgentRoles(target, refresh);

      if (key === current)
        state = { roles: response.roles, issues: response.issues, loaded: true, loading: false, error: undefined };
    } catch (cause) {
      if (key === current) state = { ...state, loading: false, error: problemOf(cause) };
    }
  }

  $effect(() => {
    const target = scope();
    const key = target ? roleScopeKey(target) : "";

    if (key !== current) void load();
  });

  return {
    get state() {
      return state;
    },
    reload: () => load(true),
  };
}
