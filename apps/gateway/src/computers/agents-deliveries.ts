import { SSH_SHELL } from "../store/ssh-permission.ts";
import { DESKTOP_BACKGROUND_PERMISSION, REMOTE_DESKTOP_PERMISSION } from "../store/desktop-consent.ts";
import { DESKTOP_ELEVATION_PERMISSION } from "../store/desktop-elevation.ts";
import { currentRunContext } from "../messengers/run-context-grant.ts";
import { SqlClient } from "effect/sql";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";

import { botThreadNoticeTitle, botThreadPermissionPrompt } from "../bots/thread-notice.ts";
import { turnReport } from "../store/turn-report.ts";
import { agentsState, type Reference } from "./agents-context.ts";
import { requireAgentModules } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { LINKED_BOT_PERMISSION } from "./capabilities.ts";
import { localAgentSender } from "./agents-senders.ts";
import { threadProjectArgs } from "./bot-delivery-origin.ts";
import { botDesktopOrigin } from "../bots/desktop-origin.ts";

/** A thread ID identifies its conversation. A remote bot can send calls from several channels,
 * so only its original call can receive details. */
const sameBotConversation = `(
  b.id IS NOT NULL AND b.conversation_id IS NULL AND b.exchange_id=c.call_id
    AND b.remote_recipient_ref=CAST(c.actor_id AS text)||'~'||substr(c.peer_node_id,1,16)
    AND b.client_request_id='linked:'||substr(c.peer_node_id,1,16)||':'||CAST(c.call_id AS text)
    AND NOT EXISTS(SELECT 1 FROM bot_turns s WHERE s.steer_target_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM bot_channel_inputs i WHERE i.turn_id=b.id AND i.status<>'dropped')
)`;

const sameThreadConversation = `(
  t.id IS NOT NULL AND t.linked_call_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT t.linked_call_id AS source
      UNION ALL SELECT s.linked_call_id FROM turn_steers s WHERE s.thread_id=t.thread_id AND s.turn_id=t.id
        AND s.status IN ('pending','accepted','delivered')
      UNION ALL SELECT NULL FROM bot_thread_watches w WHERE w.target_thread_id=t.thread_id AND w.target_turn_id=t.id
    ) input LEFT JOIN computer_agent_calls origin ON origin.owner_user_id=c.owner_user_id
      AND origin.direction='incoming' AND origin.target_kind='thread' AND origin.target_id=t.thread_id
      AND origin.target_turn_id=t.id AND origin.call_id=input.source
    WHERE origin.call_id IS NULL OR origin.detached OR origin.peer_node_id<>c.peer_node_id
      OR origin.actor_id<>c.actor_id OR origin.actor_kind<>c.actor_kind
      OR (c.actor_kind='bot' AND origin.call_id<>c.call_id)
  )
)`;

type PendingReport = Reference & {
  status: string;
  completed_at: Date;
  project_id: string | null;
  desktop_workspace: string | null;
  worker_id: string | null;
  details: { title: string; error: string | null; text: string | null } | null;
};

function reportMessage({ status, details, target_kind }: PendingReport): ReturnType<typeof turnReport> {
  if (!details) return { message: "The turn ended." };

  // A failed bot stores its diagnostic in the answer event. Thread failures live on the turn.
  if (target_kind === "bot" && status === "failed") return turnReport(status, details.text, null, 20_000);

  return turnReport(status, details.error, details.text, 20_000);
}

type PendingQuestion = Reference & {
  request_id: string;
  question_turn_id: string | null;
  request: unknown;
  title: string;
  tool_name: string;
  kind: string;
  created_at: Date;
  project_id: string;
};

// A later question can use an older parent link. Its producing turn must be checked separately.
async function callbackOrigin(host: LinkedAgents, ref: Reference, turn: string | null) {
  if (ref.actor_kind !== "thread") return {};
  const bot = ref.target_kind === "bot" || !turn || (await host.scope.run(botDesktopOrigin(turn)));

  return { bot_origin: bot };
}

async function deliverQuestion(host: LinkedAgents, q: PendingQuestion) {
  const computers = host.gateway.computers;

  if (!computers) return;

  // Claim once. No retry after an unavailable parent: the human can still answer at the home UI.
  const claimed = await host.query(
    `INSERT INTO computer_agent_events(owner_user_id,peer_node_id,call_id,event_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING event_id`,
    [host.owner, q.peer_node_id, q.call_id, q.request_id],
  );

  if (!claimed.length) return;

  try {
    const peer = await computers.computer(q.peer_node_id);

    if (!computers.canCall(q.peer_node_id) || Number(peer?.statusSinceMs ?? 0n) > new Date(q.created_at).getTime())
      return;

    const permission = q.kind === "permission" && q.actor_kind === "bot";

    if (permission && !computers.capabilities(q.peer_node_id).includes(LINKED_BOT_PERMISSION)) return;
    await requireAgentModules(host, q.actor_kind, q.target_kind);
    const home = computers.hello();
    const requestId = qualifyId(q.request_id, home.nodeId);
    const threadId = qualifyId(q.target_id, home.nodeId);
    const title = botThreadNoticeTitle(q.title);
    await host.call(
      q.peer_node_id,
      "question",
      { id: q.actor_id, kind: q.actor_kind, hops: q.hops + 1, name: "" },
      q.call_id,
      {
        event: q.request_id,
        ...(await callbackOrigin(host, q, q.question_turn_id)),
        kind: q.kind,
        ...(q.actor_kind === "bot" && (await threadProjectArgs(host, q.peer_node_id, q.project_id))),
        ...(permission && { permission_origin_call_id: q.call_id, title }),
        text: permission
          ? botThreadPermissionPrompt(title, threadId, requestId)
          : `[canopy] Your child on ${home.name} asks (${q.tool_name}).\nthread_id: ${threadId}\nrequest_id: ${requestId}\n${JSON.stringify(q.request).slice(0, 8000)}\nAnswer with answer_interaction using these ids. The user can answer in the UI instead.`,
      },
    );
  } catch {
    /* no queue across an unavailable link */
  }
}

export interface AgentsDeliveriesMethods {
  tick(): Promise<void>;
}

export const agentsDeliveriesMethods: AgentsDeliveriesMethods = {
  async tick(this: LinkedAgents): Promise<void> {
    if (this[agentsState].ticking || !this.gateway.computers) return;
    this[agentsState].ticking = true;

    try {
      const questions = await this.query<PendingQuestion>(
        (
          d,
        ) => `SELECT c.*,i.id AS request_id,i.turn_id AS question_turn_id,i.request,i.tool_name,i.kind,i.created_at,th.project_id,th.title FROM computer_agent_calls c
        JOIN threads th ON th.id=c.target_id AND th.owner_user_id=c.owner_user_id
        JOIN interaction_requests i ON i.thread_id=c.target_id AND i.status='pending'
        LEFT JOIN turns t ON t.id=i.turn_id AND t.thread_id=th.id
        WHERE c.owner_user_id=$1 AND c.direction='incoming' AND c.target_kind='thread' AND NOT c.detached
        AND (CASE WHEN c.actor_kind='bot' AND i.kind='permission' THEN
          i.tool_name NOT IN ($2, $3, $4, $5) AND c.operation IN ('spawn','send') AND c.notify AND c.report_status='pending'
          AND c.target_turn_id=t.id AND t.linked_call_id=c.call_id AND (i.expires_at IS NULL OR i.expires_at>${d.now})
          AND t.trigger='linked_agent' AND t.status IN ('queued','running')
          AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL AND ${sameThreadConversation}
        ELSE c.parent_link AND i.routed_to='parent' AND (c.actor_kind=c.target_kind OR c.report_status<>'dropped') END)
        AND NOT EXISTS(SELECT 1 FROM computer_agent_events e WHERE e.owner_user_id=c.owner_user_id AND e.peer_node_id=c.peer_node_id AND e.call_id=c.call_id AND e.event_id=i.id)`,
        [this.owner, DESKTOP_BACKGROUND_PERMISSION, DESKTOP_ELEVATION_PERMISSION, REMOTE_DESKTOP_PERMISSION, SSH_SHELL],
        { json: ["request"], dates: ["created_at"] },
      );

      for (const q of questions) await deliverQuestion(this, q);

      const due = await this.query<PendingReport>(
        (
          d,
        ) => `SELECT c.*,th.project_id,th.worker_id,coalesce(t.status,b.status) AS status,coalesce(t.completed_at,b.finished_at) AS completed_at,
        CASE WHEN c.actor_kind='bot' AND c.operation='spawn' AND c.parent_link AND c.target_steer_id IS NULL
          AND t.trigger='linked_agent' AND t.linked_call_id=c.call_id AND t.ordinal=1 AND th.memory_audience=''
          AND CAST(t.input->'desktopTask' AS text)='true'
          AND th.remote_parent_kind='bot' AND NOT th.remote_parent_detached
          AND th.remote_parent_ref=CAST(c.actor_id AS text)||'~'||substr(c.peer_node_id,1,16)
          AND c.result->'desktop'->>'workerId'=CAST(th.worker_id AS text)
          AND c.result->'desktop'->>'scratchId'=CAST(th.project_id AS text)
          AND EXISTS (SELECT 1 FROM projects p WHERE p.owner_user_id=c.owner_user_id AND p.id=th.project_id
            AND p.kind='scratch' AND p.archived_at IS NULL)
          THEN th.workspace_id END AS desktop_workspace,
        CASE WHEN ${sameBotConversation} OR ${sameThreadConversation} THEN ${d.sqlite ? "json_object" : "jsonb_build_object"}(
          'title',coalesce(th.title,bot.configuration->>'name',''), 'error',t.error,
          'text',CASE WHEN b.id IS NOT NULL THEN
            (SELECT m.text FROM bot_messages m WHERE m.bot_id=b.bot_id AND m.turn_id=b.id AND m.message_key='answer')
          ELSE
            (SELECT i.content->'agentMessage'->>'text' FROM thread_items i
             WHERE i.thread_id=t.thread_id AND i.turn_id=t.id AND i.type='agent_message'
             AND (t.status<>'failed' OR i.content->'agentMessage'->>'text' ${d.sqlite ? "REGEXP '[^\\s]'" : "~ '[^[:space:]]'"})
             ORDER BY i.last_seq DESC LIMIT 1)
          END
        ) END AS details
        FROM computer_agent_calls c
        LEFT JOIN threads th ON c.target_kind='thread' AND th.id=c.target_id AND th.owner_user_id=c.owner_user_id
        LEFT JOIN turns t ON t.thread_id=th.id AND t.id=c.target_turn_id
        LEFT JOIN bots bot ON c.target_kind='bot' AND bot.id=c.target_id AND bot.owner_user_id=c.owner_user_id
        LEFT JOIN bot_turns b ON b.bot_id=bot.id AND b.id=c.target_turn_id
        WHERE c.owner_user_id=$1 AND c.direction='incoming' AND NOT c.detached AND c.notify AND c.report_status='pending'
        AND coalesce(t.status,b.status) IN ('completed','failed','interrupted','cancelled')`,
        [this.owner],
        { json: ["details"], dates: ["completed_at"] },
      );

      for (const r of due) {
        let status = "dropped";

        try {
          const peer = await this.gateway.computers.computer(r.peer_node_id);

          if (
            !this.gateway.computers.canCall(r.peer_node_id) ||
            Number(peer?.statusSinceMs ?? 0n) > new Date(r.completed_at).getTime()
          )
            throw new Error("Parent was unavailable when the turn ended");

          await requireAgentModules(this, r.actor_kind, r.target_kind);
          const { message, failure } = reportMessage(r);

          const sender = r.details
            ? await localAgentSender(this, {
                id: r.target_id,
                sourceTurnId: r.target_turn_id,
                kind: r.target_kind,
                hops: r.hops,
                name: r.details.title,
              })
            : create(ui.AgentSenderSchema);

          const project = r.actor_kind === "bot" ? await threadProjectArgs(this, r.peer_node_id, r.project_id) : {};

          if (
            r.target_kind === "bot" &&
            !(await this.scope.run(SqlClient.SqlClient.use((sql) => currentRunContext(sql, r.target_turn_id))))
          )
            throw new Error("Private chat permissions for this request changed");

          await this.call(
            r.peer_node_id,
            "report",
            { id: r.actor_id, kind: r.actor_kind, hops: r.hops + 1, name: "", sender },
            r.call_id,
            {
              text: `[canopy] ${r.target_kind} ${qualifyId(r.target_id, this.gateway.computers.hello().nodeId)} on ${this.gateway.computers.hello().name} ended: ${r.status}.\n${message}`,
              event: r.target_turn_id,
              ...(await callbackOrigin(this, r, r.target_turn_id)),
              ...project,
              ...(r.details &&
                r.desktop_workspace && {
                  desktop_thread: r.target_id,
                  desktop_workspace: r.desktop_workspace,
                  desktop_worker: r.worker_id,
                }),
              title: r.details?.title ?? "",
              status: r.status,
              message,
              ...(failure && { failure }),
            },
          );
          status = "delivered";
        } catch {
          /* no outgoing queue: an unavailable parent never receives a delayed report */
        }

        await this.query(
          "UPDATE computer_agent_calls SET report_status=$4 WHERE owner_user_id=$1 AND peer_node_id=$2 AND call_id=$3 AND direction='incoming' AND report_status='pending'",
          [this.owner, r.peer_node_id, r.call_id, status],
        );
      }
    } finally {
      this[agentsState].ticking = false;
    }
  },
};
