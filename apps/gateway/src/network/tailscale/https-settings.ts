import { Code, ConnectError } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../../diagnostics/query-context.ts";
import { databaseNow } from "../../store/storage-sql.ts";
import { jsonRows } from "../../sql-values.ts";
import { Effect, Option } from "effect";
import type { JsonValue } from "@canopy/domain";
import type { ComputerStore } from "../../computers/store.ts";
import { decodeEntry, type ServeEntry } from "./serve.ts";

/** HTTPS over Tailscale in the network access row (migration 0083). */
export type HttpsSettings = {
  enabled: boolean;
  /** The HTTPS port chosen in Settings; null = automatic. */
  port: number | null;
  /** The loopback port of the front, kept so the Serve entry stays valid across restarts. */
  frontPort: number | null;
  /** Exactly what Canopy added to Serve and has not removed yet. */
  serve: ServeEntry | null;
};

export const NO_HTTPS: HttpsSettings = { enabled: false, port: null, frontPort: null, serve: null };

type Row = {
  tailscale_https: boolean;
  tailscale_https_port: number | null;
  tailscale_front_port: number | null;
  tailscale_serve: JsonValue;
};

export async function loadHttpsSettings(store: ComputerStore): Promise<HttpsSettings> {
  const [row] = await store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const rows = yield* sql<Row>`SELECT tailscale_https,tailscale_https_port,tailscale_front_port,tailscale_serve
        FROM network_access WHERE owner_user_id=${store.owner}`;

      return jsonRows(sql, "tailscale_serve")(rows);
    }).pipe(queryFamily("computers.store"), queryRpc),
  );

  if (!row) return NO_HTTPS;

  return {
    enabled: Boolean(row.tailscale_https),
    port: row.tailscale_https_port,
    frontPort: row.tailscale_front_port,
    serve: row.tailscale_serve === null ? null : Option.getOrNull(decodeEntry(row.tailscale_serve)),
  };
}

/** Writes only the Tailscale columns; the rest of the row belongs to network access. */
export async function saveHttpsSettings(store: ComputerStore, settings: HttpsSettings) {
  const rows = await store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql`INSERT INTO network_access (owner_user_id,tailscale_https,tailscale_https_port,tailscale_front_port,tailscale_serve)
        VALUES (${store.owner},${settings.enabled},${settings.port},${settings.frontPort},${settings.serve && JSON.stringify(settings.serve)})
        ON CONFLICT (singleton) DO UPDATE SET tailscale_https=excluded.tailscale_https,
          tailscale_https_port=excluded.tailscale_https_port,tailscale_front_port=excluded.tailscale_front_port,
          tailscale_serve=excluded.tailscale_serve,updated_at=${databaseNow(sql)}
        WHERE network_access.owner_user_id=excluded.owner_user_id RETURNING singleton`;
    }).pipe(queryFamily("computers.store"), queryRpc),
  );

  if (!rows.length) throw new ConnectError("Only the gateway owner can change network access.", Code.PermissionDenied);
}
