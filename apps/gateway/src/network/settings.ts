import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { arrayParam, jsonRows } from "../sql-values.ts";
import { databaseNow } from "../store/storage-sql.ts";
import type { ComputerStore } from "../computers/store.ts";
import { NETWORK_KINDS, type NetworkKind } from "./addresses.ts";

export type NetworkSettings = {
  enabled: boolean;
  port: number | null;
  hostnames: string[];
  allowedNetworks: NetworkKind[];
};

export const defaultNetworkSettings = (): NetworkSettings => ({
  enabled: false,
  port: null,
  hostnames: [],
  allowedNetworks: [...NETWORK_KINDS],
});

/** The network access row of this gateway (migration 0055), owner-scoped like the computer identity. */
export async function loadSettings(store: ComputerStore): Promise<NetworkSettings> {
  const [row] = await store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const rows = yield* sql<NetworkSettings>`SELECT enabled,port,hostnames,allowed_networks AS "allowedNetworks"
        FROM network_access WHERE owner_user_id=${store.owner}`;

      return jsonRows(sql, "hostnames", "allowedNetworks")(rows);
    }).pipe(queryFamily("computers.store"), queryRpc),
  );

  return row ? { ...row, enabled: Boolean(row.enabled) } : defaultNetworkSettings();
}

export async function saveSettings(store: ComputerStore, settings: NetworkSettings) {
  const rows = await store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql`INSERT INTO network_access (owner_user_id,enabled,port,hostnames,allowed_networks)
        VALUES (${store.owner},${settings.enabled},${settings.port},
                ${arrayParam(sql, settings.hostnames, "text")},${arrayParam(sql, settings.allowedNetworks, "text")})
        ON CONFLICT (singleton) DO UPDATE SET enabled=excluded.enabled, port=excluded.port,
          hostnames=excluded.hostnames, allowed_networks=excluded.allowed_networks, updated_at=${databaseNow(sql)}
        WHERE network_access.owner_user_id=excluded.owner_user_id RETURNING singleton`;
    }).pipe(queryFamily("computers.store"), queryRpc),
  );

  if (!rows.length) throw new ConnectError("Only the gateway owner can change network access.", Code.PermissionDenied);
}
