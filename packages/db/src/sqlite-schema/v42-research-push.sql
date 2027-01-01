-- Widen the event kind check in place for existing registrations. Keep queued
-- deliveries, leases and receipts, including dismissals that are still due.
CREATE TEMP TABLE saved_pushes AS SELECT * FROM mobile_push_outbox;
DROP TABLE mobile_push_outbox;

CREATE TABLE mobile_push_outbox (
  id TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid(id)),
  device_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(device_id)),
  registration_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(registration_id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)),
  destination_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(destination_id)),
  event_kind TEXT NOT NULL,
  event_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(event_id)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp(created_at, 6)),
  next_attempt_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (next_attempt_at IS NULL OR canopy_timestamp(next_attempt_at, 6)),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN -2147483648 AND 2147483647),
  ticket_id TEXT,
  dismiss_at TEXT CHECK (dismiss_at IS NULL OR canopy_timestamp(dismiss_at, 6)),
  dismissed_at TEXT CHECK (dismissed_at IS NULL OR canopy_timestamp(dismissed_at, 6)),
  dismiss_attempts INTEGER NOT NULL DEFAULT 0 CHECK (dismiss_attempts BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT mobile_push_outbox_event_kind_check CHECK (event_kind IN ('turn', 'interaction', 'message', 'approval', 'autoresearch')),
  CONSTRAINT mobile_push_outbox_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT mobile_push_outbox_registration_id_event_kind_event_id_key UNIQUE (registration_id, event_kind, event_id)
) STRICT;

INSERT INTO mobile_push_outbox SELECT * FROM temp.saved_pushes;
DROP TABLE temp.saved_pushes;
CREATE INDEX mobile_push_cleanup ON mobile_push_outbox (owner_user_id, created_at);
CREATE INDEX mobile_push_dismiss_due ON mobile_push_outbox (owner_user_id, dismiss_at) WHERE dismiss_at IS NOT NULL;
CREATE INDEX mobile_push_dismissed ON mobile_push_outbox (device_id, dismissed_at) WHERE dismissed_at IS NOT NULL;
CREATE INDEX mobile_push_due ON mobile_push_outbox (owner_user_id, next_attempt_at) WHERE next_attempt_at IS NOT NULL;
CREATE INDEX mobile_push_open_destination ON mobile_push_outbox (destination_id) WHERE dismissed_at IS NULL;

DROP TRIGGER mobile_push_turn;
DROP TRIGGER mobile_push_interaction;

-- A manual planner submission wraps the owner's message in a generated prompt.
-- Match the receipt for that exact turn. Other activity in the planner stays subject
-- to the normal direct-message and delivered-steer rules.
CREATE VIEW mobile_push_thread_turns AS
SELECT id, thread_id FROM mobile_push_owner_turns
UNION ALL
SELECT u.id, u.thread_id FROM turns u
JOIN autoresearch_threads a ON a.owner_user_id = u.author_user_id AND a.thread_id = u.thread_id
WHERE a.role = 'planner' AND u.trigger = 'user' AND EXISTS (
  SELECT 1 FROM autoresearch_plans p WHERE p.owner_user_id = a.owner_user_id AND p.thread_id = a.thread_id
    AND p.config_json->>'$.requestId' = u.client_request_id AND length(trim(p.config_json->>'$.input.message')) > 0
);

CREATE TRIGGER mobile_push_turn AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND (NEW.status IN ('completed', 'failed')
  OR (NEW.status = 'interrupted' AND NEW.interrupt_source IS NOT 'user'))
  AND EXISTS (SELECT 1 FROM mobile_push_thread_turns WHERE id = NEW.id AND thread_id = NEW.thread_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'turn', NEW.id
  FROM mobile_push_routes r WHERE module = 'threads' AND destination_id = NEW.thread_id
    AND NOT EXISTS (SELECT 1 FROM autoresearch_threads a WHERE a.owner_user_id = r.owner_user_id
      AND a.thread_id = r.destination_id AND a.run_id IS NOT NULL)
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

-- A run can block on a human request even though no owner message started that turn.
CREATE TRIGGER mobile_push_interaction AFTER INSERT ON interaction_requests
WHEN NEW.status = 'pending' AND NEW.routed_to = 'human'
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'interaction', NEW.id
  FROM mobile_push_routes r WHERE module = 'threads' AND destination_id = NEW.thread_id
    AND (EXISTS (SELECT 1 FROM mobile_push_thread_turns WHERE id = NEW.turn_id AND thread_id = NEW.thread_id)
      OR EXISTS (SELECT 1 FROM autoresearch_threads a WHERE a.owner_user_id = r.owner_user_id
        AND a.thread_id = r.destination_id AND a.run_id IS NOT NULL))
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

-- Runs can have several execution threads or none. Route directly to the owner's devices.
CREATE TRIGGER mobile_push_research AFTER UPDATE OF status ON autoresearch_runs
WHEN OLD.status IN ('running','paused') AND NEW.status IN ('completed','stopped','failed')
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT d.id, s.registration_id, d.owner_user_id, NEW.id, 'autoresearch', NEW.id
  FROM mobile_devices d JOIN mobile_push_subscriptions s ON s.device_id = d.id
  LEFT JOIN user_settings us ON us.user_id = d.owner_user_id
  WHERE d.owner_user_id = NEW.owner_user_id AND d.client_kind = 'mobile' AND d.revoked_at IS NULL
    AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
    AND (json_type(us.settings, '$.modules.enabled') IS NULL OR
      (json_type(us.settings, '$.modules.enabled') = 'array' AND EXISTS (
        SELECT 1 FROM json_each(us.settings, '$.modules.enabled') WHERE type = 'text' AND value = 'threads')))
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_dismiss_research AFTER DELETE ON autoresearch_runs
BEGIN
  UPDATE mobile_push_outbox SET dismiss_at = strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
  WHERE destination_id = OLD.id AND owner_user_id = OLD.owner_user_id AND event_kind = 'autoresearch'
    AND attempts > 0 AND dismiss_at IS NULL AND dismissed_at IS NULL;
END;
