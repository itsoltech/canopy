import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { alias, rekey } from "./identity.ts";
import { clockParts } from "./clock.ts";
import { mergeRecord } from "./merge.ts";
import { ROLE_KIND, roleKey } from "./project-role-values.ts";
import { WAITING_PROJECT } from "./project-role-apply.ts";
import { cipherOf, pruneSecrets, recordCiphers } from "./secrets.ts";
import { recordOf } from "./provider-apply.ts";
import { saveRecord, type ConfigRow } from "./persistence.ts";

/** A late origin can join an existing replica. Domain rows with local placements are never rekeyed. */
export function joinProjectRecords(
  sql: SqlClient.SqlClient,
  owner: string,
  from: ConfigRow,
  to: string,
  local: string,
) {
  return Effect.gen(function* () {
    const target = yield* recordOf(sql, owner, from.kind, to);
    const clock = (yield* sql<{ hlc: string }>`SELECT hlc FROM config_clock WHERE owner_user_id=${owner}::uuid`)[0]!;
    let result: ConfigRow;

    if (target) {
      // The generic rekey moves secrets. A join has two versions already, so keep both through conflict capture.
      if (from.kind === ROLE_KIND) {
        yield* sql`INSERT INTO config_secrets(owner_user_id,kind,global_id,field,hlc,ciphertext)
          SELECT owner_user_id,kind,${to},field,hlc,ciphertext FROM config_secrets
          WHERE owner_user_id=${owner}::uuid AND kind=${ROLE_KIND} AND global_id=${from.global_id}
          ON CONFLICT DO NOTHING`;
        yield* sql`DELETE FROM config_secrets WHERE owner_user_id=${owner}::uuid AND kind=${ROLE_KIND} AND global_id=${from.global_id}`;
      }

      result = (yield* mergeRecord(
        sql,
        owner,
        target,
        { ...from, global_id: to },
        clockParts(from.fields["document"]?.hlc ?? from.fields["origin"]?.hlc ?? "").node,
        from.kind === ROLE_KIND ? cipherOf(yield* recordCiphers(sql, owner, ROLE_KIND, to)) : undefined,
      )).row;
      yield* sql`DELETE FROM config_items WHERE owner_user_id=${owner}::uuid AND kind=${from.kind} AND global_id=${from.global_id}`;
      yield* sql`DELETE FROM config_history a USING config_history b WHERE a.owner_user_id=${owner}::uuid
        AND b.owner_user_id=a.owner_user_id AND a.kind=${from.kind} AND b.kind=a.kind
        AND a.global_id=${from.global_id} AND b.global_id=${to} AND a.field=b.field AND a.hlc=b.hlc`;
      yield* sql`UPDATE config_history SET global_id=${to} WHERE owner_user_id=${owner}::uuid AND kind=${from.kind} AND global_id=${from.global_id}`;
      yield* sql`UPDATE config_aliases SET global_id=${to} WHERE owner_user_id=${owner}::uuid AND kind=${from.kind} AND global_id=${from.global_id}`;
    } else result = yield* rekey(sql, owner, from, to);
    result.local_id = local;

    if (from.kind === ROLE_KIND) {
      result.unsupported = WAITING_PROJECT;
      yield* pruneSecrets(sql, owner, result);
    }

    yield* alias(sql, owner, from.kind, from.global_id, to);
    yield* saveRecord(sql, owner, result, clock.hlc);

    return result;
  });
}

export function moveProjectChildren(sql: SqlClient.SqlClient, owner: string, from: string, to: string, local: string) {
  return Effect.gen(function* () {
    const children = yield* sql<ConfigRow>`SELECT * FROM config_items WHERE owner_user_id=${owner}::uuid
      AND kind IN ('project_settings','worktree_policy') AND global_id=${from}`;

    for (const child of children) yield* joinProjectRecords(sql, owner, child, to, local);

    const roles = yield* sql<ConfigRow>`SELECT * FROM config_items WHERE owner_user_id=${owner}::uuid
      AND kind=${ROLE_KIND} AND starts_with(global_id,${from + ":"})`;

    for (const role of roles) {
      const scope = roleKey(role.global_id);

      if (scope) yield* joinProjectRecords(sql, owner, role, `${to}:${scope.slug}`, `${local}:${scope.slug}`);
    }
  });
}

/** Older gateways could forward opaque role records before learning how to rekey them with their parent. */
export function recoverAliasedRoles(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<ConfigRow & { project: string; placement: string }>`SELECT r.*,a.global_id AS project,
      p.local_id AS placement FROM config_items r JOIN config_aliases a ON a.owner_user_id=r.owner_user_id
      AND a.kind='project' AND a.alias_id=split_part(r.global_id,':',1)
      JOIN config_items p ON p.owner_user_id=a.owner_user_id AND p.kind='project' AND p.global_id=a.global_id
      WHERE r.owner_user_id=${owner}::uuid AND r.kind=${ROLE_KIND}`;

    for (const row of rows) {
      const scope = roleKey(row.global_id);

      if (scope)
        yield* joinProjectRecords(sql, owner, row, `${row.project}:${scope.slug}`, `${row.placement}:${scope.slug}`);
    }
  });
}
