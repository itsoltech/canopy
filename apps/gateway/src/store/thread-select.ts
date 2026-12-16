import type { SqlClient } from "effect/sql";
import { botStartedTurn } from "./bot-started-turn.ts";
import { isSqlite } from "./storage-sql.ts";
import { DISPATCHED, PENDING_PROVIDER_SWITCH } from "./turn-select.ts";
import { COMPOSER_CHOICE_SELECT, SQLITE_COMPOSER_CHOICE_SELECT } from "./composer-choice-select.ts";
import { THREAD_TASKS_SELECT } from "./thread-tasks.ts";

/** Characters of a side thread's last message in ui.Thread (the subagent card in the parent's timeline). */
const LAST_MESSAGE_PREVIEW = 600;

/** Characters read for a notification preview, before markdown and secrets are removed (thread-notice.ts). */
const NOTICE_SOURCE = 2000;

// List consumers need the UI row, never agent instructions, handoff or title-generation context.
const LIST_COLUMNS = `t.id,t.project_id,t.owner_user_id,t.kind,t.parent_thread_id,t.remote_parent_ref,
  t.remote_parent_kind,t.remote_parent_detached,t.root_thread_id,t.depth,t.origin,t.schedule_id,t.schedule_name,
  t.memory_audience,t.schedule_run,t.interaction_route,t.agent_id,t.runtime,t.provider,t.provider_profile_id,t.provider_binding_id,t.worker_id,
  t.workspace_id,t.cwd,t.fork_source_thread_id,t.fork_after_turn_id,t.status,t.status_detail,t.title,t.permission_mode_selected,
  t.title_source,t.title_revision,t.title_requested,t.last_seq,t.created_at,t.archived_at,t.archived_by,
  t.archived_by_thread_id,t.deleted_at,t.snoozed,t.snoozed_until,t.worktree_id,t.creation_request_id,t.preparation_fingerprint,
  t.provider_thread_id,'' AS title_context,
  t.context_usage,t.auto_archive_on_merge,t.newest_pull_request,t.pull_request_count,t.pull_request_revision,t.sidebar_order_key,t.rewind_pending_id`;

const PG_LIST_SETTINGS = `(t.list_settings || jsonb_strip_nulls(jsonb_build_object(
    'sandboxProfile', t.settings->'sandboxProfile', 'agentRole', t.settings->'agentRole')) ||
    CASE WHEN t.settings ? 'advisor' THEN jsonb_build_object('advisor', t.settings->'advisor') ELSE '{}'::jsonb END) AS settings`;

const SQLITE_LIST_SETTINGS = `t.policy_paused_turn_id,CASE WHEN json_type(t.settings,'$.advisor') IS NULL THEN
  json_patch(t.list_settings,json_object('sandboxProfile',t.settings->'sandboxProfile','agentRole',t.settings->'agentRole'))
  ELSE json_set(json_patch(t.list_settings,json_object('sandboxProfile',t.settings->'sandboxProfile','agentRole',t.settings->'agentRole')),
    '$.advisor',t.settings->'advisor') END AS settings`;

const SQLITE_THREAD_TASKS = `(SELECT json_object('item', json(m.content), 'later',json((
  SELECT json_group_array(CASE WHEN u.id=t.policy_paused_turn_id THEN 'running' ELSE u.status END) FROM turns o JOIN turns u ON u.thread_id=o.thread_id AND u.ordinal>o.ordinal
  WHERE o.id=m.turn_id AND u.rewind_id IS NULL)))
  FROM thread_items m WHERE m.thread_id=t.id AND m.parent_item_id IS NULL AND m.turn_id IS NOT NULL AND (
    m.type='todo_list' OR m.type='plan' OR (m.type='agent_bus_call' AND m.content->'agentBusCall'->>'toolName'='update_tasks')
    OR (m.type='tool_call' AND m.content->'toolCall'->>'name' IN ('TodoWrite','update_plan','todo_write')))
  AND NOT (m.type='plan' AND coalesce(json_array_length(m.content,'$.plan.steps'),0)=0)
  AND NOT (m.type='agent_bus_call' AND (m.status IN ('failed','declined') OR coalesce(m.content->'agentBusCall'->>'isError',false)))
  AND NOT (m.type='tool_call' AND coalesce(m.content->'toolCall'->>'isError',false))
  AND NOT EXISTS(SELECT 1 FROM turns r WHERE r.id=m.turn_id AND r.rewind_id IS NOT NULL)
  ORDER BY m.first_seq DESC LIMIT 1) AS task_list`;

export const STARTED_BY_BOT = "EXISTS (SELECT 1 FROM bot_started_threads s WHERE s.thread_id = t.id)";

// Older independent starts have origin=user. Check creation records, never later messages or watches.
function automaticStart(sqlite: boolean) {
  const marker = sqlite
    ? "json_extract(t.settings,'$.startedAutomatically')"
    : "(t.settings->>'startedAutomatically')::boolean";

  return `coalesce(${marker},
    ${STARTED_BY_BOT}
    OR (t.creation_request_id LIKE 'agent:%' AND EXISTS (
      SELECT 1 FROM turns first_turn WHERE first_turn.thread_id=t.id AND first_turn.ordinal=1
        AND first_turn.trigger IN ('agent_bus','linked_agent')))
    OR (t.creation_request_id LIKE 'room:%' AND t.memory_audience LIKE 'room:%')
    ${sqlite ? "OR EXISTS (SELECT 1 FROM automation_threads a WHERE a.thread_id=t.id AND a.owner_user_id=t.owner_user_id)" : ""},
    false)`;
}

// An asynchronous question needs the user only once the agent has stopped working.
export const BLOCKING_THREAD_INTERACTION =
  "i.question_wait IS DISTINCT FROM false OR t.status NOT IN ('running', 'creating')";

const PROJECT_SECRETS_CONFIGURED = `t.runtime = 'worker' AND EXISTS (
  SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.kind='project'
    AND p.archived_at IS NULL AND (EXISTS (SELECT 1 FROM project_secrets s WHERE s.project_id=p.id)
      OR EXISTS (SELECT 1 FROM project_logins s WHERE s.project_id=p.id)))`;

function header(sqlite: boolean, metadata: boolean, composer: string) {
  const object = sqlite ? "json_object" : "json_build_object";

  const prefix = (column: string, length: number) =>
    sqlite ? `substr(${column},1,${length})` : `left(${column},${length})`;

  const greatest = sqlite ? "max" : "greatest";

  return `
          SELECT ${metadata ? LIST_COLUMNS + "," + (sqlite ? SQLITE_LIST_SETTINGS : PG_LIST_SETTINGS) : `t.*, ${STARTED_BY_BOT} AS started_by_bot, ${PROJECT_SECRETS_CONFIGURED} AS project_secrets_configured`}, ${sqlite ? "CAST(t.last_seq AS TEXT) AS last_seq, CAST(t.pull_request_revision AS TEXT) AS pull_request_revision, CAST(t.title_revision AS TEXT) AS title_revision," : ""}
                 ${sqlite ? "t.archived_at" : `to_char(t.archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`} AS archived_at_key,
                 ${automaticStart(sqlite)} AS started_automatically,
                 -- Only the creation turn establishes an independent start. Linked senders were
                 -- qualified from the authenticated peer and actor when the turn was admitted.
                 CASE WHEN t.creation_request_id LIKE 'agent:%' AND t.kind='main' AND t.remote_parent_ref IS NULL THEN (
                   SELECT CASE WHEN u.trigger='linked_agent' AND u.input->>'sourceKind'='task'
                     THEN u.input->'sender'->>'threadId'
                     WHEN u.trigger='agent_bus' THEN (
                       SELECT CAST(s.id AS TEXT) FROM agent_bus_calls c JOIN threads s ON s.id=c.source_thread_id
                       WHERE c.id=u.agent_call_id AND c.tool='start_thread' AND c.status='completed'
                         AND c.target_thread_id=t.id AND c.target_turn_id=u.id AND s.owner_user_id=t.owner_user_id
                         AND s.deleted_at IS NULL)
                   END FROM turns u WHERE u.thread_id=t.id AND u.ordinal=1
                 ) END AS started_by_thread_id,
                 ${composer} AS last_user_turn_choices,
                 (SELECT p.kind FROM projects p WHERE p.id = t.project_id) AS project_kind,
                 EXISTS (SELECT 1 FROM workers w WHERE w.id=t.worker_id AND w.revoked_at IS NULL AND w.archived_at IS NULL
                   AND ${sqlite ? "json_type(w.capabilities,'$.threadProviderSwitch')='true'" : `w.capabilities @> '{"threadProviderSwitch":true}'::jsonb`}) AS can_switch_provider,
                 (SELECT ${object}('provider',u.provider_switch->>'provider','profileId',u.provider_switch->>'profileId',
                   'model',coalesce(u.model,''),'effort',coalesce(u.effort,''),'serviceTier',coalesce(u.service_tier,'')) FROM turns u
                   WHERE u.thread_id=t.id AND ${PENDING_PROVIDER_SWITCH} ORDER BY u.ordinal DESC LIMIT 1) AS pending_provider_selection,
                 ${
                   sqlite
                     ? `(SELECT count(*) FROM interaction_requests i WHERE i.thread_id=t.id AND i.status='pending' AND (${BLOCKING_THREAD_INTERACTION})) AS pending_interactions,
                   EXISTS(SELECT 1 FROM interaction_requests i WHERE i.thread_id=t.id AND i.status='pending') AS has_pending_requests`
                     : "requests.pending_interactions, requests.has_pending_requests"
                 },
                 -- A provider may report waiting_input before the request itself reaches the gateway.
                 CASE WHEN t.status = 'waiting_input' THEN NOT coalesce((SELECT ${botStartedTurn()} FROM turns u
                   WHERE u.thread_id = t.id AND u.status IN ('running','waiting') ORDER BY u.ordinal DESC LIMIT 1), false)
                 END AS notice_waiting_input,
                 -- Session readiness precedes dispatch of the message that created the thread.
                 EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'
                   AND (${DISPATCHED} OR (t.status = 'idle' AND t.rewind_pending_id IS NULL AND u.rewind_id IS NULL
                     AND u.ordinal = 1 AND u.trigger = 'user'
                     AND u.client_request_id IS NOT DISTINCT FROM t.creation_request_id))) AS turn_starting,
                 ${greatest}(t.created_at, coalesce((SELECT ${greatest}(u.queued_at, coalesce(u.started_at, u.queued_at), coalesce(u.completed_at, u.queued_at))
                   FROM turns u WHERE u.thread_id = t.id
                   ORDER BY ${greatest}(u.queued_at, coalesce(u.started_at, u.queued_at), coalesce(u.completed_at, u.queued_at)) DESC LIMIT 1),t.created_at)) AS last_activity_at,
                 (SELECT e.occurred_at FROM thread_items m JOIN thread_events e ON e.thread_id = m.thread_id AND e.seq = m.last_seq
                   WHERE m.thread_id = t.id AND m.type = 'agent_message' AND m.status = 'completed'
                   ORDER BY m.last_seq DESC LIMIT 1) AS last_reply_at,
                 (SELECT g.status FROM goals g WHERE g.thread_id = t.id AND g.status NOT IN ('achieved', 'cancelled') LIMIT 1) AS goal_status,
                 (SELECT count(*) FROM thread_items b WHERE b.thread_id = t.id AND b.type = 'background_task' AND b.status = 'in_progress') AS background_tasks,
                 ${sqlite ? SQLITE_THREAD_TASKS : THREAD_TASKS_SELECT},
                 -- The unseen result with what a notification shows: the turn's last answer or its error.
                 (SELECT ${object}('status', u.status, 'notice_seq', CASE WHEN ${botStartedTurn()} THEN '0' ELSE CAST(u.last_seq AS TEXT) END,
                         'interrupt_source', u.interrupt_source, 'error', ${prefix("u.error", NOTICE_SOURCE)},
                         'message', (SELECT ${prefix("m.content->'agentMessage'->>'text'", NOTICE_SOURCE)} FROM thread_items m
                                      WHERE m.thread_id = t.id AND m.turn_id = u.id AND m.type = 'agent_message' ORDER BY m.first_seq DESC LIMIT 1))
                    FROM turns u
                   WHERE u.thread_id = t.id AND u.status IN ('completed', 'failed', 'interrupted')
                     AND u.last_seq > coalesce((SELECT r.seen_seq FROM thread_reads r WHERE r.user_id = t.owner_user_id AND r.thread_id = t.id), 0)
                   ORDER BY u.last_seq DESC LIMIT 1) AS unseen_turn,
                 (SELECT ${object}('id', q.id, 'count', count(*) FILTER (WHERE NOT q.bot_started) OVER (),
                                    'kind', q.kind, 'tool', q.tool_name, 'request', ${sqlite ? "json(q.request)" : "q.request"})
                    FROM (SELECT i.id, i.kind, i.tool_name, i.request, i.created_at, ${botStartedTurn()} AS bot_started
                            FROM interaction_requests i LEFT JOIN turns u ON u.id = i.turn_id AND u.thread_id = i.thread_id
                           WHERE i.thread_id = t.id AND i.status = 'pending' AND (${BLOCKING_THREAD_INTERACTION})) q
                   ORDER BY q.bot_started, q.created_at DESC, q.id DESC LIMIT 1) AS notice_interaction,
                 (SELECT u.status FROM turns u WHERE u.thread_id = t.id AND u.status IN ('completed', 'failed', 'interrupted')
                   ORDER BY u.ordinal DESC LIMIT 1) AS last_turn_status,
                 coalesce((SELECT r.marked_unread FROM thread_reads r WHERE r.user_id = t.owner_user_id AND r.thread_id = t.id), false) AS marked_unread,
                 (SELECT a.title FROM threads a WHERE a.id = t.archived_by_thread_id AND a.deleted_at IS NULL) AS archived_by_thread_title,
                 CASE WHEN t.kind = 'side' OR t.remote_parent_ref IS NOT NULL THEN
                   (SELECT ${prefix("m.content->'agentMessage'->>'text'", LAST_MESSAGE_PREVIEW)} FROM thread_items m
                     WHERE m.thread_id = t.id AND m.type = 'agent_message' ORDER BY m.first_seq DESC LIMIT 1) END AS last_message,
                 (SELECT CAST((ft.ordinal - (SELECT count(*) FROM turns w WHERE w.thread_id = ft.thread_id AND w.withdrawn IS NOT NULL AND w.ordinal < ft.ordinal)) AS INTEGER)
                    FROM turns ft WHERE ft.id = t.fork_after_turn_id) AS fork_after_turn_ordinal,
                 (SELECT ${object}('id', wt.id, 'branch', wt.branch, 'path', wt.path, 'base_ref', wt.base_ref,
                                           'repo_root', wt.repo_root, 'worker_id', wt.worker_id, 'created_at', wt.created_at, 'removed_at', wt.removed_at,
                                           'detached_commit', wt.detached_commit, 'branch_source', wt.branch_source, 'external', ${sqlite ? "json(CASE wt.external WHEN 1 THEN 'true' ELSE 'false' END)" : "wt.external"})
                    FROM worktrees wt WHERE wt.id = t.worktree_id) AS worktree,
                 (SELECT ${object}('branch', h.branch, 'detached_commit', h.detached_commit)
                    FROM checkout_heads h WHERE t.worktree_id IS NULL AND h.workspace_id = t.workspace_id) AS checkout_head,
                 (SELECT ${object}('agent_cli', ti.agent_cli, 'mode', ti.mode, 'imported_at', ti.imported_at,
                                           'source_agent', ti.source_agent, 'source_branch', ti.source_branch)
                    FROM thread_imports ti WHERE ti.thread_id = t.id) AS imported
            FROM threads t ${
              sqlite
                ? ""
                : `CROSS JOIN LATERAL (
              SELECT count(*) FILTER (WHERE ${BLOCKING_THREAD_INTERACTION}) AS pending_interactions,
                     count(*) > 0 AS has_pending_requests
                FROM interaction_requests i WHERE i.thread_id = t.id AND i.status = 'pending'
            ) requests`
            }`;
}

/** Header projection for bound thread and list queries on both engines. */
export function threadHeader(sql: SqlClient.SqlClient, metadata = false) {
  if (!isSqlite(sql))
    return sql.literal(header(false, metadata, `(SELECT row_to_json(c) FROM (${COMPOSER_CHOICE_SELECT}) c)`));

  const choice = `(SELECT json_object('turn_id',c.turn_id,'created_at',c.created_at,'model',c.model,
     'effort',c.effort,'service_tier',c.service_tier,'permission_mode',c.permission_mode)
     FROM (${SQLITE_COMPOSER_CHOICE_SELECT}) c)`;

  return sql.literal(header(true, metadata, choice));
}
