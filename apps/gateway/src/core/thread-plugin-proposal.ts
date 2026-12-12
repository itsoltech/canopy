import { commitProposal } from "../store/plugin-proposal.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { AgentBusArgs } from "@canopy/domain";
import { AttachmentRejected, prepareAttachment, type PreparedAttachment } from "../attachments/prepare.ts";
import { Invalid, type CallSource, type ThreadRow } from "../store/index.ts";
import { PLUGIN_PROPOSAL_TURN_REQUIRED } from "../store/plugin-proposal-source.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { buildPluginProposal } from "../plugin-proposal-archive.ts";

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
  const limits = await core.publicationLimits;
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

  const { result, seq, event } = await core[coreState].actions.run(commitProposal(source, owner, worker, file));

  core.hub.publishThread(
    source.threadId,
    create(ui.ThreadUpdateSchema, { change: { case: "event", value: { seq, event } } }),
  );

  return result;
}
