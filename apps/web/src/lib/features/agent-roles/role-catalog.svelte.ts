import type { ui } from "@canopy/contracts";
import { roleCatalogRead, type RoleScope } from "./api.ts";

export interface RoleCatalogState {
  readonly roles: readonly ui.ProjectAgentRole[];
  readonly issues: readonly ui.ProjectAgentRoleIssue[];
  /** Listed at least once for the current scope. */
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | undefined;
}

/** Composers and settings share the project's metadata read and refresh together after edits. */
export function useAgentRoles(scope: () => RoleScope | undefined) {
  const read = $derived.by(() => {
    const target = scope();

    return target && roleCatalogRead(target);
  });

  return {
    get state(): RoleCatalogState {
      const snapshot = read?.snapshot;

      return {
        roles: snapshot?.data?.roles ?? [],
        issues: snapshot?.data?.issues ?? [],
        loaded: snapshot?.loaded ?? false,
        loading: snapshot?.loading ?? false,
        error: snapshot?.error || undefined,
      };
    },
    reload: () => read?.reload().catch(() => {}),
  };
}
