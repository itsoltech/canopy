import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { linkedModulesConnected } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";

const snapshots = new WeakMap<
  LinkedAgents,
  Map<string, { at: number; controls: Promise<bots.ListThreadApprovalsResponse> }>
>();

/** A just-accepted delegation must not wait for a cached empty response to expire. */
export function invalidateLinkedThreadControls(host: LinkedAgents, botId: string) {
  snapshots.get(host)?.delete(botId);
}

export async function linkedBotThreadApprovals(host: LinkedAgents, botId: string) {
  return (await linkedBotThreadControls(host, botId)).approvals;
}

/** Batch live turn receipts with pending permissions over the same authenticated route. */
export async function linkedBotThreadControls(host: LinkedAgents, botId: string) {
  if (!host.gateway.computers || !(await linkedModulesConnected(host)))
    return create(bots.ListThreadApprovalsResponseSchema);
  let cache = snapshots.get(host);

  if (!cache) snapshots.set(host, (cache = new Map()));
  const previous = cache.get(botId);

  if (previous && Date.now() - previous.at < 1000) return previous.controls;
  const current = { at: Date.now(), controls: readLinkedControls(host, botId) };
  cache.set(botId, current);

  try {
    const controls = await current.controls;

    // A positive result needs a fresh home decision on the next read after a module change.
    if ((controls.approvals.length || controls.previewTurns.length) && cache.get(botId) === current)
      cache.delete(botId);

    return controls;
  } catch (error) {
    if (cache.get(botId) === current) cache.delete(botId);
    throw error;
  }
}

async function readLinkedControls(host: LinkedAgents, botId: string) {
  const refs = await host.query<{ peer_node_id: string; target_id: string }>(
    `SELECT DISTINCT c.peer_node_id,c.target_id FROM computer_agent_calls c JOIN bots b ON b.id=c.actor_id
     WHERE c.owner_user_id=$1 AND b.owner_user_id=c.owner_user_id AND c.actor_kind='bot'
     AND c.target_id IS NOT NULL AND c.direction='outgoing' AND c.operation='spawn' AND c.parent_link AND NOT c.detached AND c.target_kind='thread'
     AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL AND b.id=$2`,
    [host.owner, botId],
  );

  const reachable = new Set(host.gateway.computers?.reachable() ?? []);

  const homes = Map.groupBy(
    refs.filter((r) => reachable.has(r.peer_node_id)),
    (r) => r.peer_node_id,
  );

  const controls = create(bots.ListThreadApprovalsResponseSchema);

  for (const [node, threads] of homes) {
    for (let offset = 0; offset < threads.length; offset += 512) {
      const batch = threads.slice(offset, offset + 512).map((r) => qualifyId(r.target_id, node));

      try {
        const pending = await host.ui(
          "ListThreadApprovals",
          create(bots.ListThreadApprovalsRequestSchema, {
            threadId: batch[0]!,
            otherThreadIds: batch.slice(1),
            includePreviewTurns: true,
          }),
          bots.ListThreadApprovalsResponseSchema,
        );

        if (!host.gateway.computers?.reachable().includes(node)) continue;
        controls.previewTurns.push(...pending.previewTurns);

        for (const card of pending.approvals) {
          // The request id routes directly to its thread's home; answering never enumerates peers.
          controls.approvals.push(create(bots.BotApprovalSchema, { ...card, id: card.requestId, botId }));
        }
      } catch {
        /* Offline/older homes remain answerable from their thread UI. */
      }
    }
  }

  return controls;
}
