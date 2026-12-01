import { isSqlite } from "../store/storage-sql.ts";
import { creationEpoch } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { configLock } from "../config-sync/persistence.ts";
import { libraryReceipt, type NewLibraryItem } from "./library-store.ts";
import { parseT3Setting } from "@canopy/domain/t3-settings";

/** A provider ID can be reused after deletion. Only the original row represents the selected source login. */
export const t3Accounts = (sql: SqlClient.SqlClient, owner: string, worker: string) =>
  sql<{
    id: string;
    run_id: string;
    source_key: string;
    root_id: string;
    instance: string;
    harness: string;
    original: boolean;
    missing: boolean;
  }>`
  SELECT l.id,l.run_id,l.source_key,l.root_id,l.target->>'sourceInstance' AS instance,l.target->>'harness' AS harness,
    coalesce((${creationEpoch(sql)})=l.target->>'createdAt',false) AS original,p.id IS NULL AS missing
  FROM import_library_items l LEFT JOIN provider_instances p ON p.created_by=l.owner_user_id AND p.harness=l.target->>'harness' AND p.id=l.target->>'instanceId'
  WHERE l.owner_user_id=${owner} AND l.worker_id=${worker} AND l.agent_cli='t3' AND l.kind='setting'
  AND l.status='done' AND ${isSqlite(sql) ? sql`json_type(l.target,'$.instanceId') IS NOT NULL` : sql`l.target ? 'instanceId'`}`;

export const releaseMissingT3Accounts = (
  sql: SqlClient.SqlClient,
  owner: string,
  worker: string,
  items: readonly NewLibraryItem[],
) =>
  Effect.gen(function* () {
    const choices = new Set(
      items.flatMap((i) => (i.agentCli === "t3" && parseT3Setting(i.value)?.type === "account" ? [i.sourceKey] : [])),
    );

    if (!choices.size) return;
    yield* configLock(sql, owner);

    for (const row of yield* t3Accounts(sql, owner, worker))
      if (row.missing && choices.has(row.source_key)) yield* libraryReceipt(row, "undone")(sql);
  });
