import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { instanceIds, type CatalogInstanceIds } from "./aliases.ts";
import { isRoleBinding, type RoleBinding } from "./project-role-values.ts";

function localProfile(ids: CatalogInstanceIds, binding: RoleBinding, self: string) {
  const { harness, profile, clock } = binding;

  if (harness === "acp") return self === binding.node ? profile : undefined;

  if (profile === "native") return profile;
  const local = ids.findLocal(harness, profile);

  if (!clock) return self === binding.node ? (local ?? profile) : undefined;

  // Independent instances originally named alike may have split since this role was saved.
  const split = `${profile}-${clock.split(".")[2]?.slice(0, 8)}`;
  const hasSplit = ids.findLocal(harness, split);

  if (hasSplit && ids.fieldClock(harness, split) === clock) return hasSplit;

  if (local) {
    const canonical = ids.toGlobal(harness, local);

    if (ids.fieldClock(harness, canonical) === clock || canonical !== profile) return local;
  }

  return undefined;
}

export function sharedBinding(ids: CatalogInstanceIds, provider: string, self: string) {
  const [name, profile] = provider.split(":");

  if (!name || !profile) return null;
  const harness = name.toLowerCase();

  const global = harness === "acp" ? profile : ids.toGlobal(harness, profile);

  return { harness, profile: global, node: self, clock: ids.fieldClock(harness, global) ?? "" };
}

/** Read under the same project lock as the Markdown. Never execute a different home's local ACP command. */
export function roleProviderBindings(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    const [identity] = yield* sql<{
      node_id: string;
    }>`SELECT node_id FROM computer_identity WHERE owner_user_id=${owner}::uuid`;

    const ids = yield* instanceIds(sql, owner, true);

    return {
      resolve(role: ui.ProjectAgentRole, binding: RoleBinding | null) {
        if (!binding || !role.provider) return role;
        const local = isRoleBinding(binding) && localProfile(ids, binding, identity?.node_id ?? "");

        if (local) role.provider = `${binding.harness.toUpperCase()}:${local}`;
        else
          role.launchError ||=
            "The role’s provider profile is unavailable on this computer. Choose another profile in the role settings.";

        return role;
      },
    };
  });
}
