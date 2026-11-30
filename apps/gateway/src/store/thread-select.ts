import { DISPATCHED, PENDING_PROVIDER_SWITCH } from "./turn-select.ts";
import { COMPOSER_CHOICE_SELECT } from "./composer-choice-select.ts";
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
  t.provider_thread_id,''::text AS title_context,
  t.context_usage,t.auto_archive_on_merge,t.newest_pull_request,t.pull_request_count,t.pull_request_revision,t.sidebar_order_key,t.rewind_pending_id,
  (t.list_settings || jsonb_strip_nulls(jsonb_build_object(
    'sandboxProfile', t.settings->'sandboxProfile', 'agentRole', t.settings->'agentRole')) ||
    CASE WHEN t.settings ? 'advisor' THEN jsonb_build_object('advisor', t.settings->'advisor') ELSE '{}'::jsonb END) AS settings`;

export const STARTED_BY_BOT = "EXISTS (SELECT 1 FROM bot_started_threads s WHERE s.thread_id = t.id)";

// An asynchronous question needs the user only once the agent has stopped working.
export const BLOCKING_THREAD_INTERACTION =
  "i.question_wait IS DISTINCT FROM false OR t.status NOT IN ('running', 'creating')";

const PROJECT_SECRETS_CONFIGURED = `t.runtime = 'worker' AND EXISTS (
  SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.kind='project'
    AND p.archived_at IS NULL AND (EXISTS (SELECT 1 FROM project_secrets s WHERE s.project_id=p.id)
      OR EXISTS (SELECT 1 FROM project_logins s WHERE s.project_id=p.id)))`;

export const listThreadSelect = (where: string, extraColumns = "") => threadSelect(where, extraColumns, true);

/** The thread columns (ThreadRow) with the joined ones, for `FROM threads t` and the given clauses. */
export const threadSelect = (where: string, extraColumns = "", metadata = false) => `
          SELECT ${metadata ? LIST_COLUMNS : `t.*, ${STARTED_BY_BOT} AS started_by_bot, ${PROJECT_SECRETS_CONFIGURED} AS project_secrets_configured`}, to_char(t.archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS archived_at_key,
                 (SELECT row_to_json(c) FROM (${COMPOSER_CHOICE_SELECT}) c) AS last_user_turn_choices,
                 (SELECT p.kind FROM projects p WHERE p.id = t.project_id) AS project_kind, ${extraColumns}
                 EXISTS (SELECT 1 FROM workers w WHERE w.id=t.worker_id AND w.revoked_at IS NULL AND w.archived_at IS NULL
                   AND w.capabilities @> '{"threadProviderSwitch":true}'::jsonb) AS can_switch_provider,
                 (SELECT json_build_object('provider',u.provider_switch->>'provider','profileId',u.provider_switch->>'profileId',
                   'model',coalesce(u.model,''),'effort',coalesce(u.effort,''),'serviceTier',coalesce(u.service_tier,'')) FROM turns u
                   WHERE u.thread_id=t.id AND ${PENDING_PROVIDER_SWITCH} ORDER BY u.ordinal DESC LIMIT 1) AS pending_provider_selection,
                 requests.pending_interactions, requests.has_pending_requests,
                 -- Session readiness precedes dispatch of the message that created the thread.
                 EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'
                   AND (${DISPATCHED} OR (t.status = 'idle' AND t.rewind_pending_id IS NULL AND u.rewind_id IS NULL
                     AND u.ordinal = 1 AND u.trigger = 'user'
                     AND u.client_request_id IS NOT DISTINCT FROM t.creation_request_id))) AS turn_starting,
                 greatest(t.created_at, (SELECT greatest(u.queued_at, coalesce(u.started_at, u.queued_at), coalesce(u.completed_at, u.queued_at))
                   FROM turns u WHERE u.thread_id = t.id
                   ORDER BY greatest(u.queued_at, coalesce(u.started_at, u.queued_at), coalesce(u.completed_at, u.queued_at)) DESC LIMIT 1)) AS last_activity_at,
                 (SELECT e.occurred_at FROM thread_items m JOIN thread_events e ON e.thread_id = m.thread_id AND e.seq = m.last_seq
                   WHERE m.thread_id = t.id AND m.type = 'agent_message' AND m.status = 'completed'
                   ORDER BY m.last_seq DESC LIMIT 1) AS last_reply_at,
                 (SELECT g.status FROM goals g WHERE g.thread_id = t.id AND g.status NOT IN ('achieved', 'cancelled') LIMIT 1) AS goal_status,
                 (SELECT count(*) FROM thread_items b WHERE b.thread_id = t.id AND b.type = 'background_task' AND b.status = 'in_progress') AS background_tasks,
                 ${THREAD_TASKS_SELECT},
                 -- The unseen result with what a notification shows: the turn's last answer or its error.
                 (SELECT json_build_object('status', u.status, 'interrupt_source', u.interrupt_source, 'error', left(u.error, ${NOTICE_SOURCE}),
                         'message', (SELECT left(m.content->'agentMessage'->>'text', ${NOTICE_SOURCE}) FROM thread_items m
                                      WHERE m.thread_id = t.id AND m.turn_id = u.id AND m.type = 'agent_message' ORDER BY m.first_seq DESC LIMIT 1))
                    FROM turns u
                   WHERE u.thread_id = t.id AND u.status IN ('completed', 'failed', 'interrupted')
                     AND u.last_seq > coalesce((SELECT r.seen_seq FROM thread_reads r WHERE r.user_id = t.owner_user_id AND r.thread_id = t.id), 0)
                   ORDER BY u.last_seq DESC LIMIT 1) AS unseen_turn,
                 (SELECT json_build_object('kind', i.kind, 'tool', i.tool_name, 'request', i.request) FROM interaction_requests i
                   WHERE i.thread_id = t.id AND i.status = 'pending' AND (i.question_wait IS DISTINCT FROM false OR t.status NOT IN ('running', 'creating'))
                   ORDER BY i.created_at DESC LIMIT 1) AS notice_interaction,
                 (SELECT u.status FROM turns u WHERE u.thread_id = t.id AND u.status IN ('completed', 'failed', 'interrupted')
                   ORDER BY u.ordinal DESC LIMIT 1) AS last_turn_status,
                 coalesce((SELECT r.marked_unread FROM thread_reads r WHERE r.user_id = t.owner_user_id AND r.thread_id = t.id), false) AS marked_unread,
                 (SELECT a.title FROM threads a WHERE a.id = t.archived_by_thread_id AND a.deleted_at IS NULL) AS archived_by_thread_title,
                 CASE WHEN t.kind = 'side' OR t.remote_parent_ref IS NOT NULL THEN
                   (SELECT left(m.content->'agentMessage'->>'text', ${LAST_MESSAGE_PREVIEW}) FROM thread_items m
                     WHERE m.thread_id = t.id AND m.type = 'agent_message' ORDER BY m.first_seq DESC LIMIT 1) END AS last_message,
                 (SELECT (ft.ordinal - (SELECT count(*) FROM turns w WHERE w.thread_id = ft.thread_id AND w.withdrawn IS NOT NULL AND w.ordinal < ft.ordinal))::int
                    FROM turns ft WHERE ft.id = t.fork_after_turn_id) AS fork_after_turn_ordinal,
                 (SELECT json_build_object('id', wt.id, 'branch', wt.branch, 'path', wt.path, 'base_ref', wt.base_ref,
                                           'repo_root', wt.repo_root, 'worker_id', wt.worker_id, 'created_at', wt.created_at, 'removed_at', wt.removed_at,
                                           'detached_commit', wt.detached_commit, 'branch_source', wt.branch_source, 'external', wt.external)
                    FROM worktrees wt WHERE wt.id = t.worktree_id) AS worktree,
                 (SELECT json_build_object('branch', h.branch, 'detached_commit', h.detached_commit)
                    FROM checkout_heads h WHERE t.worktree_id IS NULL AND h.workspace_id = t.workspace_id) AS checkout_head,
                 (SELECT json_build_object('agent_cli', ti.agent_cli, 'mode', ti.mode, 'imported_at', ti.imported_at,
                                           'source_agent', ti.source_agent, 'source_branch', ti.source_branch)
                    FROM thread_imports ti WHERE ti.thread_id = t.id) AS imported
            FROM threads t CROSS JOIN LATERAL (
              SELECT count(*) FILTER (WHERE ${BLOCKING_THREAD_INTERACTION}) AS pending_interactions,
                     count(*) > 0 AS has_pending_requests
                FROM interaction_requests i WHERE i.thread_id = t.id AND i.status = 'pending'
            ) requests ${where}`;
