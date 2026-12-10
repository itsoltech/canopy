-- Both admission and delivery honor a snooze on a thread or its active parent.
CREATE VIEW mobile_push_muted_threads AS
SELECT target.id AS thread_id, target.owner_user_id
FROM threads target
WHERE EXISTS (
  SELECT 1 FROM threads candidate
  WHERE candidate.id IN (target.id, target.parent_thread_id)
    AND candidate.owner_user_id = target.owner_user_id AND candidate.snoozed
    AND (candidate.snoozed_until IS NULL OR candidate.snoozed_until > strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
    AND candidate.archived_at IS NULL AND candidate.deleted_at IS NULL AND candidate.moved_to IS NULL
);

CREATE VIEW mobile_push_routes AS
SELECT d.id AS device_id, s.registration_id, target.owner_user_id, target.destination_id, target.module
FROM (
  SELECT id AS destination_id, owner_user_id, 'threads' AS module FROM threads t
  WHERE archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL AND origin <> 'agent'
    AND NOT EXISTS (SELECT 1 FROM mobile_push_muted_threads m WHERE m.thread_id = t.id AND m.owner_user_id = t.owner_user_id)
  UNION ALL
  SELECT id, owner_user_id, 'bots' FROM bots WHERE archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL
) target
JOIN mobile_devices d ON d.owner_user_id = target.owner_user_id AND d.client_kind = 'mobile' AND d.revoked_at IS NULL
JOIN mobile_push_subscriptions s ON s.device_id = d.id AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
LEFT JOIN user_settings us ON us.user_id = target.owner_user_id
WHERE json_type(us.settings, '$.modules.enabled') IS NULL OR EXISTS (
  SELECT 1 FROM json_each(us.settings, '$.modules.enabled') e
  WHERE CASE json_type(us.settings, '$.modules.enabled')
    WHEN 'object' THEN e.key = target.module
    ELSE e.type = 'text' AND e.value = target.module
  END
);

CREATE TRIGGER mobile_push_turn AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND (NEW.status IN ('completed', 'failed')
  OR (NEW.status = 'interrupted' AND NEW.interrupt_source IS NOT 'user'))
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'turn', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_interaction AFTER INSERT ON interaction_requests
WHEN NEW.status = 'pending' AND NEW.routed_to = 'human'
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'interaction', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_bot_message AFTER INSERT ON bot_messages
WHEN NEW.kind = 'message' AND NEW.sender_id = NEW.bot_id AND NEW.recipient_id = 'user'
  AND NEW.created_at >= strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 minute')
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'message', NEW.id
  FROM mobile_push_routes WHERE module = 'bots' AND destination_id = NEW.bot_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_bot_approval AFTER INSERT ON bot_approvals
WHEN NEW.status = 'pending' AND NEW.created_at >= strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 minute')
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'approval', NEW.id
  FROM mobile_push_routes WHERE module = 'bots' AND destination_id = NEW.bot_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_dismiss_turn_read AFTER INSERT ON thread_reads WHEN NOT NEW.marked_unread
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = NEW.thread_id AND owner_user_id = NEW.user_id AND event_kind = 'turn'
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;

CREATE TRIGGER mobile_push_dismiss_turn AFTER UPDATE OF seen_seq, seen_at, marked_unread ON thread_reads WHEN NOT NEW.marked_unread
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = NEW.thread_id AND owner_user_id = NEW.user_id AND event_kind = 'turn'
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;

CREATE TRIGGER mobile_push_dismiss_interaction AFTER UPDATE OF status ON interaction_requests
WHEN OLD.status = 'pending' AND NEW.status <> 'pending'
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = NEW.thread_id AND event_kind = 'interaction' AND event_id = NEW.id
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;

CREATE TRIGGER mobile_push_dismiss_message AFTER UPDATE OF last_read_seq ON bots
WHEN NEW.last_read_seq > OLD.last_read_seq
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = NEW.id AND owner_user_id = NEW.owner_user_id AND event_kind = 'message'
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;

CREATE TRIGGER mobile_push_dismiss_approval AFTER UPDATE OF status ON bot_approvals
WHEN OLD.status = 'pending' AND NEW.status <> 'pending'
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = NEW.bot_id AND event_kind = 'approval' AND event_id = NEW.id
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;
