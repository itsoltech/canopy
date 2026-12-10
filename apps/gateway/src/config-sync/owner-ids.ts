import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { instanceIds } from "./aliases.ts";
import { projectIds } from "./project-aliases.ts";
import { proxyIds } from "./proxy-aliases.ts";
import { configRows } from "./record-query.ts";
import { WORKER_KIND } from "./worker-records.ts";

/** Repository entry points for code outside the database layer: each reads the current database client itself. */
export const ownerInstanceIds = (owner: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => instanceIds(sql, owner));

export const ownerProjectIds = (owner: string) => Effect.flatMap(SqlClient.SqlClient, (sql) => projectIds(sql, owner));

export const ownerProxyIds = (owner: string) => Effect.flatMap(SqlClient.SqlClient, (sql) => proxyIds(sql, owner));

/** Instance and project ids together, in one database run. */
export const ownerWorkerRecordIds = (owner: string) =>
  Effect.all({ instances: ownerInstanceIds(owner), projects: ownerProjectIds(owner) });

/** Records of other computers' workers, as their homes last wrote them. */
export function foreignWorkerRecords(owner: string, node: string) {
  return SqlClient.SqlClient.use((sql) =>
    configRows(
      sql,
      sql`config_items WHERE owner_user_id=${owner} AND kind=${WORKER_KIND}
        AND home_node_id<>${node} AND unsupported='' ORDER BY home_node_id,global_id`,
    ),
  );
}

/** The shared record that names a linked computer. */
export function computerRecord(owner: string, node: string) {
  return SqlClient.SqlClient.use((sql) =>
    configRows(sql, sql`config_items WHERE owner_user_id=${owner} AND kind='computer' AND global_id=${node}`),
  ).pipe(Effect.map((rows) => rows[0]));
}
