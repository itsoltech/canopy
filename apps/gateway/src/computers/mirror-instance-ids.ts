import { fromBinary, type DescMessage, type Message } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { CONFIG_SYNC } from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { instanceIds, mapInstanceIds } from "../config-sync/aliases.ts";
import type { ComputerStore } from "./store.ts";
import type { LinkedComputers } from "./runtime.ts";

/** Mirror records keep the home's slugs. Its overview supplies just the exceptions to local slug = global slug. */
export async function* publishMirrorInstances(
  host: LinkedComputers,
  node: string,
  updates: AsyncIterable<link.MirrorUpdate>,
) {
  for await (const update of updates) {
    if (update.overview && host.config) {
      const rows = await host.store.query<{ key: string; slug: string }>(
        `SELECT split_part(i.global_id,':',1) || ':' || i.local_id AS key,split_part(i.global_id,':',2) AS slug
         FROM config_items i JOIN computer_peers p ON p.owner_user_id=i.owner_user_id
         WHERE i.owner_user_id=$1::uuid AND i.kind='instance' AND i.unsupported=''
         AND split_part(i.global_id,':',2)<>i.local_id AND p.node_id=$2 AND p.via_node_id IS NULL
         AND p.share_config AND p.peer_share_config AND p.capabilities ? $3`,
        [host.store.owner, node, CONFIG_SYNC],
        "mirrors.read",
      );

      update.overview.mirrorInstanceIds = Object.fromEntries(rows.map(({ key, slug }) => [key, slug]));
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
      WHERE p.owner_user_id=${owner}::uuid AND p.node_id=${node} AND p.via_node_id IS NULL
        AND p.share_config AND p.peer_share_config AND p.capabilities ? ${CONFIG_SYNC}`;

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
  return store.runtime.runPromise(
    SqlClient.SqlClient.use((sql) => localizeMirrorInstances(sql, store.owner, node, desc, messages)),
  );
}
