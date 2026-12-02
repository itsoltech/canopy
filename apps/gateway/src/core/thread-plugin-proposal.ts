import { create, type JsonValue } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus, ui } from "@canopy/contracts";
import type { AgentBusArgs } from "@canopy/domain";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { AttachmentRejected, prepareAttachment, type PreparedAttachment } from "../attachments/prepare.ts";
import { insertCall } from "../store/agent-bus-queries.ts";
import { AttachmentStore, toUiAttachment } from "../store/attachments.ts";
import { writeMediaItem } from "../store/image-message.ts";
import { Invalid, type CallSource, type ThreadRow } from "../store/index.ts";
import { lockPluginProposalSource, PLUGIN_PROPOSAL_TURN_REQUIRED } from "../store/plugin-proposal-source.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { buildPluginProposal } from "./plugin-proposal-archive.ts";

export async function publishThreadPluginProposal(
  core: GatewayCore,
  source: CallSource,
  caller: ThreadRow,
  args: AgentBusArgs["propose_plugin"],
  connection?: WorkerConnection,
): Promise<JsonValue> {
  const { userId: owner } = core[coreState].options;
  const worker = caller.worker_id;

  if (!connection?.isOpen || !worker || core.link.connections.get(worker) !== connection)
    throw new Invalid(PLUGIN_PROPOSAL_TURN_REQUIRED);

  const archive = buildPluginProposal(args);
  const limits = await core.attachmentLimits;
  let file: PreparedAttachment;

  try {
    file = await prepareAttachment(archive.name, archive.bytes, {
      ...limits,
      maxFileBytes: Math.min(limits.maxFileBytes, limits.maxMessageBytes),
    });
  } catch (error) {
    if (error instanceof AttachmentRejected) throw new Invalid(error.message);
    throw error;
  }

  const { result, seq, event } = await core[coreState].actions.run(
    Effect.flatMap(SqlClient.SqlClient, (sql) => commitProposal(sql, source, owner, worker, file)),
  );

  core.hub.publishThread(
    source.threadId,
    create(ui.ThreadUpdateSchema, { change: { case: "event", value: { seq, event } } }),
  );

  return result;
}

function commitProposal(
  sql: SqlClient.SqlClient,
  source: CallSource,
  owner: string,
  worker: string,
  file: PreparedAttachment,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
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
