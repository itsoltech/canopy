CREATE VIEW turn_sources AS
SELECT u.id AS turn_id,
        CASE
            WHEN tc.tool IN ('spawn_thread', 'start_thread') THEN 'task'
            WHEN tc.tool = 'ask_user' THEN 'answer'
            WHEN tc.id IS NOT NULL THEN 'message'
            WHEN nc.id IS NOT NULL THEN 'report'
            WHEN u.interaction_request_id IS NOT NULL THEN 'question'
            WHEN u.schedule_id IS NOT NULL THEN 'schedule'
            WHEN u.trigger = 'background_task' THEN 'background_task'
            ELSE NULL
        END AS source_kind,
        CASE
            WHEN tc.tool = 'ask_user' THEN qa.answered_by_thread_id
            ELSE COALESCE(tc.source_thread_id, nc.target_thread_id, ir.thread_id, sc.source_thread_id)
        END AS source_thread_id,
    rt.status AS source_status,
    ir.kind AS question_kind,
    ir.tool_name AS question_tool,
    st.title AS source_title,
    st.provider AS source_provider,
    st.provider_profile_id AS source_profile_id,
    COALESCE(NULLIF(su.model, ''), st.settings ->> 'model', '') AS source_model,
    st.project_id AS source_project_id,
    st.worker_id AS source_worker_id,
        CASE
            WHEN u.trigger = 'background_task' THEN (SELECT json_group_array(n.item_id ORDER BY n.ended_at, n.item_id) FROM background_task_notes n WHERE n.turn_id = u.id)
            ELSE NULL
        END AS background_item_ids,
    qa.answered_by_bot_id AS answer_bot_id
   FROM turns u
     LEFT JOIN agent_bus_calls tc ON tc.id = u.agent_call_id AND tc.target_turn_id = u.id
     LEFT JOIN interaction_requests qa ON tc.tool = 'ask_user' AND qa.question_call_id = tc.id
     LEFT JOIN agent_bus_calls nc ON nc.id = u.agent_call_id AND nc.notified_turn_id = u.id
     LEFT JOIN turns rt ON rt.id = nc.target_turn_id
     LEFT JOIN interaction_requests ir ON ir.id = u.interaction_request_id
     LEFT JOIN schedules s ON s.id = u.schedule_id
     LEFT JOIN agent_bus_calls sc ON sc.id = s.created_by_call_id
     LEFT JOIN threads st ON st.id =
        CASE
            WHEN tc.tool = 'ask_user' THEN qa.answered_by_thread_id
            ELSE COALESCE(tc.source_thread_id, nc.target_thread_id, ir.thread_id, sc.source_thread_id)
        END
     LEFT JOIN turns su ON su.id =
        CASE
            WHEN tc.tool = 'ask_user' THEN NULL
            ELSE tc.source_turn_id
        END;

CREATE VIEW github_pr_projection_summaries AS
SELECT owner_user_id,
    id,
    created_at,
    summary,
    canopy_pr_summary_hash(account_id, access_revision, summary) AS summary_hash
   FROM ( SELECT p.owner_user_id,
            p.id,
            p.created_at,
            a.id AS account_id,
            a.revision AS access_revision,
            COALESCE(c.payload -> 'summary',
                CASE
                    WHEN p.summary_account_id = a.id THEN p.summary
                    ELSE NULL
                END) AS summary
           FROM github_pull_requests p
             LEFT JOIN github_repository_accounts r ON r.owner_user_id = p.owner_user_id AND r.repository_id = p.repository_id
             LEFT JOIN github_accounts a ON a.owner_user_id = r.owner_user_id AND a.id = r.account_id AND a.status = 'connected'
             LEFT JOIN github_pr_cache c ON c.owner_user_id = a.owner_user_id AND c.account_id = a.id AND c.access_revision = a.revision AND c.cache_key = ((('summary:' || p.repository_id) || ':') || p.number)) v;

CREATE VIEW usage_activity_buckets AS
SELECT b.owner_user_id,
    b.bucket_start,
    b.provider,
    b.model,
    b.requested_service_tier,
    b.input_tokens,
    b.output_tokens,
    b.cached_input_tokens,
    b.cache_write_input_tokens,
    b.reasoning_output_tokens,
    b.reported_cost_usd,
    b.reports,
    b.unknown_cost_reports,
    b.revision,
    b.estimated_cost_usd,
    b.unknown_estimated_cost_reports,
    b.effective_cost_usd,
    b.unknown_effective_cost_reports,
    b.effective_reported_cost_reports,
    b.effective_estimated_cost_reports,
    b.activity_key,
    b.bot_name,
    b.worker_key,
    b.worker_name,
    substr(COALESCE(NULLIF(bot.configuration ->> 'name', ''), b.bot_name), 1, 80) AS activity_bot_name,
    substr(COALESCE(NULLIF(w.name, ''), b.worker_name), 1, 200) AS usage_worker_name
   FROM usage_buckets b
     LEFT JOIN bots bot ON bot.owner_user_id = b.owner_user_id AND bot.id =
        CASE
            WHEN b.activity_key GLOB 'bot:*' THEN substr(b.activity_key, 5)
            ELSE NULL
        END
     LEFT JOIN workers w ON w.id = NULLIF(b.worker_key, '') AND (w.owner_user_id = b.owner_user_id OR w.owner_user_id IS NULL);

CREATE VIEW memory_reflection_inputs AS
SELECT u.id AS message_id,
    u.thread_id,
    u.id AS turn_id,
    NULL AS steer_id,
    u.queued_at AS created_at,
    u.author_user_id,
    u.input
   FROM turns u
  WHERE u.trigger = 'user' AND json_type(u.input, '$.humanAuthored') = 'true' AND u.started_at IS NOT NULL AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND (u.status IN ('completed', 'interrupted', 'failed'))
UNION ALL
 SELECT s.id AS message_id,
    s.thread_id,
    s.turn_id,
    s.id AS steer_id,
    s.created_at,
    s.author_user_id,
    s.input
   FROM turn_steers s
     JOIN turns u ON u.id = s.turn_id AND u.thread_id = s.thread_id
  WHERE s.status = 'delivered' AND s.delivered_seq IS NOT NULL AND s.author_user_id IS NOT NULL AND json_type(s.input, '$.humanAuthored') = 'true' AND u.rewind_id IS NULL AND u.withdrawn IS NULL;
