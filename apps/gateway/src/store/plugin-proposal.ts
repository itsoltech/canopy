import { withSqlTransaction } from "./transaction.ts";
import { type JsonValue, create } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus } from "@canopy/contracts";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { insertCall } from "./agent-bus-queries.ts";
import type { CallSource } from "./agent-bus-types.ts";
import { AttachmentStore, toUiAttachment } from "./attachments.ts";
import { writeMediaItem } from "./image-message.ts";
import { lockPluginProposalSource } from "./plugin-proposal-source.ts";
import type { PreparedAttachment } from "./prepared-attachment.ts";
import { isSqlite } from "./storage-sql.ts";

export function pluginProposalsAvailable() {
  return SqlClient.SqlClient.use((sql) => Effect.succeed(isSqlite(sql)));
}

export function commitProposal(source: CallSource, owner: string, worker: string, file: PreparedAttachment) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* lockPluginProposalSource(sql, source, owner, worker);
      const attachment = yield* AttachmentStore.use((store) => store.create({ ...file, ownerUserId: owner }));
      yield* sql`UPDATE attachments SET thread_id=${source.threadId},turn_id=${source.turnId}
        WHERE id=${attachment.id} AND owner_user_id=${owner}`;

      const item = create(ItemSchema, {
        itemId: `plugin-proposal-${source.callId}`,
        status: ItemStatus.COMPLETED,
        content: { case: "pluginProposal", value: { attachment: toUiAttachment(attachment) } },
      });

      const { seq, event } = yield* writeMediaItem(sql, source, item);
      const result: JsonValue = { proposed: true, item_id: item.itemId, attachment_id: attachment.id };
      yield* insertCall(sql, {
        source,
        tool: PLUGIN_PROPOSAL_TOOL,
        args: {},
        status: "completed",
        result,
      });
      yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
        VALUES (${source.callId},${owner},'thread.propose_plugin','thread',${source.threadId},
          ${JSON.stringify({ turn_id: source.turnId, item_id: item.itemId, attachment_id: attachment.id })})`;

      return { result, seq, event };
    }),
  );
}
