import {
  pauseSqliteAdmission,
  sqliteChoices,
  sqliteGrants,
  sqliteSequences,
  sqliteWriteTable,
} from "./consolidation-sqlite-write.ts";
import { Effect } from "effect";
import { encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { ident, staged, type Database, type SelectedTable } from "@canopy/consolidation/catalog";
import type { MergeMatch } from "./consolidation-merge.ts";
import {
  consolidationError,
  type ApprovedConsolidationSecret,
  type ConsolidationApproval,
  type ConsolidationInput,
  type ConsolidationReview,
} from "@canopy/consolidation/types";

export function writeConsolidation(
  target: Database,
  input: ConsolidationInput,
  tables: readonly SelectedTable[],
  review: ConsolidationReview,
  matches: readonly MergeMatch[],
  approval: ConsolidationApproval,
  approvedSecrets: readonly ApprovedConsolidationSecret[],
) {
  return Effect.gen(function* () {
    const decisions = matches.map(({ id, table, sourceKey }) => ({
      table_name: table,
      source_key: sourceKey,
      choice: approval.conflictChoices[id],
    }));

    yield* sqliteChoices(target, JSON.stringify(decisions));
    yield* storeApprovedSecrets(target, input, tables, review, matches, approval, approvedSecrets);
    yield* retireSourceLeases(
      target,
      tables.some(({ name }) => name === "slack_channel_contexts"),
    );
    // The selected account supplies its complete access policy, even when its grant list is empty.
    yield* sqliteGrants(target, input.target.ownerUserId);

    const populated = tables.filter(({ name }) => review.counts[name]);

    const admission = yield* pauseSqliteAdmission(target, populated);
    yield* sqliteSequences(target, populated);

    for (const table of populated) yield* sqliteWriteTable(target, table, insertConflicts.get(table.name) ?? "");

    return admission;
  });
}

function storeApprovedSecrets(
  target: Database,
  input: ConsolidationInput,
  tables: readonly SelectedTable[],
  review: ConsolidationReview,
  matches: readonly MergeMatch[],
  approval: ConsolidationApproval,
  approvedSecrets: readonly ApprovedConsolidationSecret[],
) {
  return Effect.gen(function* () {
    const received = new Map(approvedSecrets.map(({ id, plaintext }) => [id, plaintext]));

    const expected = review.secrets.filter((entry) => {
      const match = matches.find(({ table, sourceKey }) => table === entry.table && sourceKey === entry.sourceKey);

      return !match || approval.conflictChoices[match.id] === "source";
    });

    if (
      received.size !== approvedSecrets.length ||
      received.size !== expected.length ||
      expected.some((entry) => !received.has(entry.id))
    )
      return yield* Effect.fail(
        consolidationError("The approved secret transfer does not match the selected configuration."),
      );

    for (const entry of expected) {
      const table = tables.find(({ name }) => name === entry.table);
      const selected = received.get(entry.id);

      if (!table?.secret || selected === undefined)
        return yield* Effect.fail(consolidationError("A selected secret no longer has an import mapping."));

      const column = ident(table.secret);
      const envelope = encryptSecret(input.target.secretsKey, selected);
      const hasKeyId = table.columns.includes("key_id");
      const setKeyId = hasKeyId ? ",key_id=$3" : "";
      const values = hasKeyId ? [envelope, entry.sourceKey, SECRETS_KEY_ID] : [envelope, entry.sourceKey];

      const updated = yield* target.unsafe(
        `UPDATE ${staged(table.name, target)} SET ${column}=$1${setKeyId}
        WHERE __source_key=$2 AND __has_secret AND ${column} IS NULL RETURNING __source_key`,
        values,
      );

      if (updated.length !== 1)
        return yield* Effect.fail(consolidationError("A selected secret must match exactly one staged credential."));
      received.delete(entry.id);
    }
  });
}

function retireSourceLeases(sql: Database, hasSlackContext: boolean) {
  return Effect.gen(function* () {
    yield* sql`UPDATE ${sql.unsafe(staged("schedules", sql))} SET lease_owner=NULL,lease_until=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("turns", sql))} SET lease_owner=NULL,lease_until=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("bot_turns", sql))} SET lease_token=NULL,lease_until=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("worker_configs", sql))} SET applied_at=NULL,applied_version=NULL,applied_ok=NULL,apply_report=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("connector_accounts", sql))} SET slack_refresh_attempt=NULL,slack_refresh_started_at=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("github_accounts", sql))} SET refresh_lease=NULL,refresh_lease_until=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("messenger_accounts", sql))} SET lease_holder=NULL,lease_token=NULL,lease_until=NULL,
      refresh_attempt=NULL,refresh_started_at=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("messenger_outbound", sql))} SET lease_token=NULL`;

    if (hasSlackContext)
      yield* sql`UPDATE ${sql.unsafe(staged("slack_channel_contexts", sql))} SET lease_id=NULL,lease_until=NULL`;
    yield* sql`UPDATE ${sql.unsafe(staged("thread_secrets", sql))} SET applied_revision=0,file_path=NULL`;
  });
}

const insertConflicts = new Map([
  ["blobs", "ON CONFLICT (sha256) DO NOTHING"],
  ["connector_project_grants", "ON CONFLICT (account_id,project_id) DO NOTHING"],
  ["agent_memory_scopes", "ON CONFLICT (owner_user_id,scope_key) DO UPDATE SET revision=excluded.revision"],
]);
