-- Retained authoritative rows only. Fork and moved history are stored as references or snapshots.
WITH events AS (
  SELECT t.owner_user_id, substr(t.created_at, 1, 10) AS day, 1 AS threads,
    t.origin = 'agent' OR t.remote_parent_kind IS 'thread' AS subagents,
    0 AS turns, 0 AS messages
  FROM threads t
  WHERE t.purged_at IS NULL
    AND coalesce(t.creation_request_id, '') NOT GLOB 'move:*'
    AND NOT EXISTS (SELECT 1 FROM computer_moved_threads m WHERE m.thread_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM thread_imports i WHERE i.thread_id = t.id)
  UNION ALL
  SELECT t.owner_user_id, substr(u.started_at, 1, 10), 0, 0, 1, 0
  FROM turns u JOIN threads t ON t.id = u.thread_id
  WHERE u.started_at IS NOT NULL AND u.trigger <> 'import'
  UNION ALL
  SELECT t.owner_user_id, substr(e.occurred_at, 1, 10), 0, 0, 0, 1
  FROM thread_items i
  JOIN thread_events e ON e.thread_id = i.thread_id AND e.seq = i.first_seq
  JOIN threads t ON t.id = i.thread_id
  JOIN turns u ON u.id = i.turn_id AND u.thread_id = i.thread_id
  WHERE i.type IN ('user_message','agent_message') AND i.parent_item_id IS NULL AND u.trigger <> 'import'
)
INSERT INTO owner_activity_days (owner_user_id, day, threads, subagents, turns, messages)
SELECT owner_user_id, day, sum(threads), sum(subagents), sum(turns), sum(messages)
FROM events GROUP BY owner_user_id, day;

INSERT INTO owner_activity_agents (owner_user_id, day, provider, profile_id)
SELECT DISTINCT t.owner_user_id, substr(u.started_at, 1, 10), u.provider,
  coalesce(nullif(u.provider_profile_id, ''), 'native')
FROM turns u JOIN threads t ON t.id = u.thread_id
WHERE u.started_at IS NOT NULL AND u.trigger <> 'import' AND u.provider IS NOT NULL;
