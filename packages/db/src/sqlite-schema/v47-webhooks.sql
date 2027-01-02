ALTER TABLE threads ADD COLUMN created_by_mcp INTEGER NOT NULL DEFAULT 0 CHECK (created_by_mcp IN (0,1));

CREATE TABLE external_mcp_webhooks (
  id TEXT PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer TEXT,
  grant_id TEXT,
  created_by TEXT NOT NULL,
  name TEXT NOT NULL,
  url_origin TEXT NOT NULL,
  url_encrypted BLOB NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  events TEXT NOT NULL CHECK (json_type(events)='array' AND json_array_length(events)>0),
  filters TEXT NOT NULL CHECK (json_type(filters)='object'),
  auth_type TEXT NOT NULL CHECK (auth_type IN ('hmac_sha256','bearer','none')),
  secret_encrypted BLOB,
  signature_header TEXT NOT NULL DEFAULT 'X-Canopy-Signature',
  one_shot INTEGER NOT NULL CHECK (one_shot IN (0,1)),
  expires_at TEXT CHECK (expires_at IS NULL OR canopy_timestamp(expires_at,3)),
  created_at TEXT NOT NULL CHECK (canopy_timestamp(created_at,3)),
  updated_at TEXT NOT NULL CHECK (canopy_timestamp(updated_at,3)),
  CHECK ((issuer IS NULL)=(grant_id IS NULL)),
  CHECK ((auth_type='none')=(secret_encrypted IS NULL)),
  FOREIGN KEY (owner_user_id,issuer,grant_id) REFERENCES external_mcp_grants(owner_user_id,issuer,grant_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX external_mcp_webhook_grant ON external_mcp_webhooks(owner_user_id,issuer,grant_id);

-- App subscriptions have no OAuth dependency. A grant must still belong to the enabled issuer.
CREATE VIEW external_mcp_webhook_routes AS
  SELECT w.*, (w.grant_id IS NULL OR (m.enabled IS 1 AND g.expires_at>unixepoch('now','subsec')*1000)) AS active,
    g.expires_at AS grant_expires_at
  FROM external_mcp_webhooks w
    JOIN users u ON u.id=w.owner_user_id AND u.disabled_at IS NULL
    LEFT JOIN external_mcp_grants g ON g.owner_user_id=w.owner_user_id AND g.issuer=w.issuer AND g.grant_id=w.grant_id
    LEFT JOIN external_mcp_settings m ON m.owner_user_id=w.owner_user_id AND m.origin=w.issuer;

CREATE TRIGGER external_mcp_webhook_pause AFTER UPDATE OF enabled ON external_mcp_settings
WHEN NOT NEW.enabled
BEGIN
  DELETE FROM external_mcp_deliveries WHERE next_attempt_ms IS NOT NULL AND webhook_id IN
    (SELECT id FROM external_mcp_webhooks WHERE owner_user_id=NEW.owner_user_id AND grant_id IS NOT NULL);
END;

-- The pending outbox becomes a bounded receipt log. Only a retry can retain an encrypted body.
CREATE TABLE external_mcp_deliveries (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE DEFAULT (canopy_random_uuid()),
  webhook_id TEXT NOT NULL REFERENCES external_mcp_webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')),
  thread_id TEXT COLLATE NOCASE,
  turn_id TEXT COLLATE NOCASE,
  interaction_id TEXT COLLATE NOCASE,
  archive_seq INTEGER,
  body_encrypted BLOB,
  next_attempt_ms INTEGER DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER,
  latency_ms INTEGER,
  error TEXT,
  CHECK (next_attempt_ms IS NOT NULL OR body_encrypted IS NULL)
) STRICT;
CREATE INDEX external_mcp_delivery_log ON external_mcp_deliveries(webhook_id,seq);
CREATE INDEX external_mcp_outbox ON external_mcp_deliveries(webhook_id,seq) WHERE next_attempt_ms IS NOT NULL;

CREATE TRIGGER external_mcp_delivery_limit AFTER INSERT ON external_mcp_deliveries
WHEN NEW.event<>'webhook.test' AND EXISTS (SELECT 1 FROM external_mcp_deliveries WHERE webhook_id=NEW.webhook_id
  AND next_attempt_ms IS NOT NULL LIMIT 1 OFFSET 128)
BEGIN
  UPDATE external_mcp_deliveries SET next_attempt_ms=NULL,error='Queue full' WHERE seq=NEW.seq;
END;

CREATE TRIGGER external_mcp_delivery_retention AFTER UPDATE OF next_attempt_ms ON external_mcp_deliveries
WHEN NEW.next_attempt_ms IS NULL
BEGIN
  DELETE FROM external_mcp_deliveries WHERE webhook_id=NEW.webhook_id AND next_attempt_ms IS NULL AND seq<=(
    SELECT seq FROM external_mcp_deliveries WHERE webhook_id=NEW.webhook_id AND next_attempt_ms IS NULL
    ORDER BY seq DESC LIMIT 1 OFFSET 50);
END;

-- Check the same scope on capture and immediately before disclosure. Project and provider can change.
CREATE VIEW external_mcp_webhook_matches AS
  SELECT w.id AS webhook_id,t.id AS thread_id,t.last_seq,w.events
  FROM threads t JOIN external_mcp_webhook_routes w ON w.owner_user_id=t.owner_user_id
    JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.archived_at IS NULL AND NOT p.config_deleted
  WHERE t.deleted_at IS NULL AND t.moved_to IS NULL AND t.memory_audience=''
    AND w.enabled AND w.active
    AND (w.expires_at IS NULL OR w.expires_at>strftime('%Y-%m-%dT%H:%M:%f000Z','now'))
    AND NOT EXISTS (SELECT 1 FROM user_settings s WHERE s.user_id=t.owner_user_id
      AND s.settings->'modules'->'enabled' IS NOT NULL
      AND 'threads' NOT IN (SELECT value FROM json_each(s.settings->'modules'->'enabled')))
    AND (w.filters->'projectIds' IS NULL OR t.project_id IN (SELECT value FROM json_each(w.filters,'$.projectIds')))
    AND (w.filters->'threadIds' IS NULL OR t.id IN (SELECT value FROM json_each(w.filters,'$.threadIds')))
    AND (w.filters->'providers' IS NULL OR t.provider IN (SELECT value FROM json_each(w.filters,'$.providers')))
    AND (w.filters->'createdByMcp' IS NULL OR t.created_by_mcp=w.filters->>'createdByMcp')
    AND (coalesce(w.filters->>'onlyMainThreads',0)=0 OR t.kind='main');

CREATE VIEW external_mcp_webhook_events(event,thread_id,turn_id,interaction_id) AS SELECT NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER external_mcp_webhook_enqueue INSTEAD OF INSERT ON external_mcp_webhook_events
BEGIN
  INSERT INTO external_mcp_deliveries(webhook_id,event,thread_id,turn_id,interaction_id,archive_seq)
  SELECT m.webhook_id,NEW.event,m.thread_id,NEW.turn_id,NEW.interaction_id,
    CASE WHEN NEW.event='thread.archived' THEN m.last_seq END
  FROM external_mcp_webhook_matches m
  WHERE m.thread_id=NEW.thread_id AND NEW.event IN (SELECT value FROM json_each(m.events));
END;

CREATE TRIGGER external_mcp_webhook_turn AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND NEW.status IN ('completed','failed','interrupted')
  AND NEW.trigger<>'import' AND EXISTS (SELECT 1 FROM external_mcp_webhooks WHERE enabled)
BEGIN
  INSERT INTO external_mcp_webhook_events VALUES('turn.'||NEW.status,NEW.thread_id,NEW.id,NULL);
END;

CREATE TRIGGER external_mcp_webhook_interaction AFTER INSERT ON interaction_requests
WHEN NEW.status='pending' AND EXISTS (SELECT 1 FROM external_mcp_webhooks WHERE enabled)
BEGIN
  INSERT INTO external_mcp_webhook_events VALUES('interaction.created',NEW.thread_id,NEW.turn_id,NEW.id);
END;

CREATE TRIGGER external_mcp_webhook_archive AFTER UPDATE OF archived_at ON threads
WHEN OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM external_mcp_webhooks WHERE enabled)
BEGIN
  INSERT INTO external_mcp_webhook_events VALUES('thread.archived',NEW.id,NULL,NULL);
END;
