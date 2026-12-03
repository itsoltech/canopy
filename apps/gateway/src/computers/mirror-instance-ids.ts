import { runDatabase } from "../database-runner.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { fromBinary, type DescMessage, type Message } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { CONFIG_SYNC } from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { instanceIds, mapInstanceIds } from "../config-sync/aliases.ts";
import type { ComputerStore } from "./store.ts";
import type { LinkedComputers } from "./runtime.ts";

const configCapable = (sql: SqlClient.SqlClient) =>
  isSqlite(sql)
    ? sql`EXISTS (SELECT 1 FROM json_each(p.capabilities) WHERE value=${CONFIG_SYNC})`
    : sql`p.capabilities ? ${CONFIG_SYNC}`;

/** Mirror records keep the home's slugs. Its overview supplies just the exceptions to local slug = global slug. */
export async function* publishMirrorInstances(
  host: LinkedComputers,
  node: string,
  updates: AsyncIterable<link.MirrorUpdate>,
) {
  for await (const update of updates) {
    if (update.overview && host.config) {
      const rows = await runDatabase(
        host.store.runtime,
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{ global_id: string; local_id: string }>`SELECT i.global_id,i.local_id FROM config_items i
          JOIN computer_peers p ON p.owner_user_id=i.owner_user_id
          WHERE i.owner_user_id=${host.store.owner} AND i.kind='instance' AND i.unsupported=''
          AND p.node_id=${node} AND p.via_node_id IS NULL AND p.share_config AND p.peer_share_config
          AND ${configCapable(sql)}`,
        ).pipe(queryFamily("mirrors.read"), queryRpc),
      );

      update.overview.mirrorInstanceIds = Object.fromEntries(
        rows.flatMap(({ global_id, local_id }) => {
          const [harness, slug] = global_id.split(":");

          return slug && slug !== local_id ? [[harness + ":" + local_id, slug]] : [];
        }),
      );
    }

    yield update;
  }
}

/** Resolve a mirror at read time so existing snapshots and later changes to the viewer's aliases work too. */
export function localizeMirrorInstances(
  sql: SqlClient.SqlClient,
  owner: string,
  node: string,
  desc: DescMessage,
  messages: readonly Message[],
) {
  return Effect.gen(function* () {
    let named = false;

    for (const message of messages)
      mapInstanceIds(desc, message, (_harness, id) => {
        named ||= id !== "native";

        return id;
      });

    if (!named) return;

    const [state] = yield* sql<{ overview: Uint8Array | null }>`
      SELECT s.overview FROM computer_peers p LEFT JOIN computer_mirror_state s
        ON s.owner_user_id=p.owner_user_id AND s.origin_node_id=p.node_id
      WHERE p.owner_user_id=${owner} AND p.node_id=${node} AND p.via_node_id IS NULL
        AND p.share_config AND p.peer_share_config AND ${configCapable(sql)}`;

    if (!state) return;
    const aliases = state.overview && fromBinary(ui.GetOverviewResponseSchema, state.overview).mirrorInstanceIds;
    const ids = yield* instanceIds(sql, owner);

    for (const message of messages)
      mapInstanceIds(desc, message, (harness, id) => ids.toLocal(harness, aliases?.[`${harness}:${id}`] ?? id));
  });
}

export function readMirrorInstances(
  store: ComputerStore,
  node: string,
  desc: DescMessage,
  messages: readonly Message[],
) {
  return runDatabase(
    store.runtime,
    SqlClient.SqlClient.use((sql) => localizeMirrorInstances(sql, store.owner, node, desc, messages)),
  );
}
