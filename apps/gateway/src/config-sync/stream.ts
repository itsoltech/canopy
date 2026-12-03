import { detachDatabaseScope, runDetachedDatabase } from "../database-runner.ts";
import { configRows } from "./record-query.ts";
import { create } from "@bufbuild/protobuf";
import { computerLink as link } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { setTimeout } from "node:timers/promises";
import { type ConfigSync } from "./engine.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { wireItem } from "./merge.ts";
import { SCHEMAS } from "./receive.ts";
import { outgoingSecrets, versionKey } from "./secrets.ts";
import { isRoleValue, ROLE_KIND } from "./project-role-values.ts";
import type { ClockRow } from "./persistence.ts";

export async function* watchConfig(sync: ConfigSync, cursor: string, signal: AbortSignal, allowed: () => boolean) {
  signal.throwIfAborted();

  if (!allowed()) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);
  yield create(link.ConfigUpdateSchema, { hello: { schemas: { ...SCHEMAS } } });
  let checkpoint = cursor;

  while (!signal.aborted) {
    if (!allowed()) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);

    const clock = (
      await detachDatabaseScope(() =>
        sync.store.query<ClockRow>(
          "SELECT epoch,CAST(revision AS TEXT) AS revision,hlc FROM config_clock WHERE owner_user_id=$1",
          [sync.store.owner],
          "config.sync",
        ),
      )
    )[0]!;

    const [epoch, revision] = checkpoint.split(":");
    const reset = epoch !== clock.epoch || !/^\d+$/.test(revision ?? "") || BigInt(revision!) > BigInt(clock.revision);
    const after = reset ? "0" : revision!;

    // A commit can overtake the clock read. Bound this batch by the committed clock, so no cursor skips it.
    const rows = await runDetachedDatabase(
      sync.store.runtime,
      SqlClient.SqlClient.use((sql) =>
        configRows(
          sql,
          sql`config_items WHERE owner_user_id=${sync.store.owner}
      AND revision>${after} AND revision<=${clock.revision} ORDER BY config_items.revision LIMIT 100`,
        ),
      ).pipe(queryFamily("config.sync"), queryRpc),
    );

    const nextRevision = rows.length === 100 ? rows.at(-1)!.revision : clock.revision;
    const next = `${clock.epoch}:${nextRevision}`;

    if (reset || rows.length || checkpoint !== next) {
      if (!allowed()) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);

      // Secret values are decrypted for this batch only and exist nowhere else in plain form.
      const secrets = await runDetachedDatabase(
        sync.store.runtime,
        Effect.flatMap(SqlClient.SqlClient, (sql) => outgoingSecrets(sql, sync.store.owner, sync.store.key, rows)).pipe(
          queryFamily("config.sync"),
          queryRpc,
        ),
      );

      // A newer commit can replace a document between the metadata and ciphertext reads. Its new
      // revision follows this checkpoint. Never publish an incomplete old version to an opaque relay.
      const ready = rows.filter((row) => {
        if (row.kind !== ROLE_KIND || row.schema_version !== 1) return true;
        const field = row.fields["document"];

        return (
          !field ||
          !isRoleValue(field.value) ||
          !field.value.hash ||
          secrets.has(versionKey(row.kind, row.global_id, "document", field.hlc))
        );
      });

      signal.throwIfAborted();

      if (!allowed()) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);
      yield create(link.ConfigUpdateSchema, {
        items: ready.map((row) => wireItem(row, secrets)),
        checkpoint: next,
        reset,
      });
      checkpoint = next;
    }

    // Aborting the stream interrupts its idle wait.
    if (rows.length < 100) await setTimeout(250, undefined, { signal }).catch(() => {});
  }
}
