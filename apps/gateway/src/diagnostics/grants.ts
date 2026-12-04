import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "./query-context.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import type { DiagnosticsHost } from "./ports.ts";
import type { HomeLogExport } from "./log-home.ts";

export async function diagnosticsGrants(host: DiagnosticsHost) {
  const store = host.computers?.store;

  if (!store) return create(ui.DiagnosticsGrantsSchema);

  const rows = await store.query<{ origin_computer_id: string; permission: string }>(
    `SELECT origin_computer_id,'diagnostics_read' AS permission FROM diagnostics_grants WHERE owner_user_id=$1
     UNION ALL SELECT origin_computer_id,'diagnostics_logs' AS permission FROM diagnostics_log_grants WHERE owner_user_id=$1
     ORDER BY origin_computer_id,permission`,
    [store.owner],
  );

  return create(ui.DiagnosticsGrantsSchema, {
    grants: rows.map((row) => ({ originComputerId: row.origin_computer_id, permission: row.permission })),
  });
}

export async function setDiagnosticsGrant(
  host: DiagnosticsHost,
  homeLogs: Pick<HomeLogExport, "revoke">,
  request: ui.DiagnosticsGrantRequest,
) {
  const store = host.computers?.store;
  const peer = await store?.computer(request.originComputerId);
  const permission = request.permission || "diagnostics_read";

  if (!["diagnostics_read", "diagnostics_logs"].includes(permission))
    throw new ConnectError("Choose a diagnostics permission", Code.InvalidArgument);
  const table = permission === "diagnostics_logs" ? "diagnostics_log_grants" : "diagnostics_grants";

  if (!store || !peer?.via_node_id || !["origin", "both"].includes(peer.relay_role))
    throw new ConnectError("Choose a computer shared through a relay", Code.InvalidArgument);
  await store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const changed = request.enabled
            ? yield* sql`INSERT INTO ${sql(table)}(owner_user_id,origin_computer_id,via_node_id)
          VALUES(${store.owner},${peer.node_id},${peer.via_node_id}) ON CONFLICT DO NOTHING RETURNING origin_computer_id`
            : yield* sql`DELETE FROM ${sql(table)} WHERE owner_user_id=${store.owner} AND origin_computer_id=${peer.node_id}
          RETURNING origin_computer_id`;

          if (changed.length)
            yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,details)
        VALUES(${crypto.randomUUID()},${store.owner},'diagnostics.grant','computer',${JSON.stringify({ enabled: request.enabled, origin: peer.node_id, permission })})`;
        }),
      );
    }).pipe(queryFamily("computers.store"), queryRpc),
  );

  if (!request.enabled && host.computers)
    host.invalidateGrant(peer.via_node_id, {
      targetNodeId: peer.node_id,
      homeNodeId: host.computers.hello().nodeId,
      permission,
    });

  if (!request.enabled && permission === "diagnostics_logs") homeLogs.revoke(peer.node_id);

  return diagnosticsGrants(host);
}
