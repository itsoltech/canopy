-- Freeze the effective v14 policy while both the room and its former project are known.
-- An absent parent or a parent set to inherit had an effective ceiling of off.
WITH modes(mode,rank) AS (VALUES ('off',0),('shadow',1),('findings',2),('correct',3),('continue',4)),
effective AS MATERIALIZED (
  SELECT r.owner_user_id,r.id,
    min(coalesce(child.rank,4),coalesce(parent.rank,0)) AS rank,
    max(0,coalesce(rp.changed_ms,0),coalesce(pp.changed_ms,0)) AS changed_ms
  FROM bot_rooms r
  LEFT JOIN finish_policies rp ON rp.kind='room' AND rp.scope_id=r.id AND rp.owner_user_id=r.owner_user_id
  LEFT JOIN finish_policies pp ON pp.kind='project' AND pp.scope_id=r.project_id AND pp.owner_user_id=r.owner_user_id
  LEFT JOIN modes child ON child.mode=rp.mode
  LEFT JOIN modes parent ON parent.mode=pp.mode
  WHERE rp.mode IS NOT NULL OR pp.mode IS NOT NULL
)
INSERT INTO finish_policies(owner_user_id,kind,scope_id,mode,changed_ms)
  SELECT e.owner_user_id,'room',e.id,m.mode,e.changed_ms FROM effective e JOIN modes m ON m.rank=e.rank
  WHERE true ON CONFLICT(owner_user_id,kind,scope_id) DO UPDATE SET mode=excluded.mode,changed_ms=excluded.changed_ms;

ALTER TABLE finish_budget_reservations RENAME TO finish_budget_reservations_v14;
CREATE TABLE finish_budget_reservations (
  id TEXT NOT NULL PRIMARY KEY,
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('project','bot','room')),
  scope_id TEXT COLLATE NOCASE NOT NULL,
  day_ms INTEGER NOT NULL,
  tokens INTEGER NOT NULL CHECK(tokens>=0),
  settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN (0,1))
) STRICT;
-- A source check can already have been purged. Keep its original charge in that case.
INSERT INTO finish_budget_reservations(id,owner_user_id,scope_kind,scope_id,day_ms,tokens,settled)
  SELECT b.id,b.owner_user_id,CASE WHEN c.id IS NULL THEN b.scope_kind ELSE 'room' END,
    coalesce(c.scope_id,b.scope_id),b.day_ms,b.tokens,b.settled
  FROM finish_budget_reservations_v14 b
  LEFT JOIN finish_checks c ON c.id=b.id AND c.owner_user_id=b.owner_user_id AND c.kind='room';
DROP TABLE finish_budget_reservations_v14;
CREATE INDEX finish_budget_day ON finish_budget_reservations(owner_user_id,day_ms,scope_kind,scope_id);

-- Packets already issued to workers carry the old project authority. The normal
-- reconciliation loop interrupts their runs and rejects late results after restart.
UPDATE bot_room_discussions SET status='stopped'
  WHERE id IN (SELECT discussion_id FROM bot_room_jobs WHERE status IN ('running','checking'));
UPDATE bot_room_jobs SET status='cancelled',detail='Group upgraded during assignment.'
  WHERE status IN ('running','queued','checking') AND discussion_id IN (SELECT id FROM bot_room_discussions WHERE status='stopped');
UPDATE finish_checks SET state='cancelled',decision='superseded'
  WHERE kind='room' AND state IN ('queued','checking','reacting');
UPDATE finish_checks SET project_id=NULL WHERE kind='room' AND project_id IS NOT NULL;

DROP TRIGGER bot_room_project_access_revoked;
DROP TRIGGER bot_room_member_access_revoked;
DROP INDEX bot_rooms_project;
ALTER TABLE bot_rooms DROP COLUMN project_id;
CREATE INDEX bot_rooms_owner ON bot_rooms(owner_user_id,archived);

CREATE TRIGGER bot_room_member_access_revoked AFTER UPDATE OF archived_at,deleted_at,moved_to ON bots
WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  OR (OLD.moved_to IS NULL AND NEW.moved_to IS NOT NULL)
BEGIN
  UPDATE bot_room_discussions SET status='stopped'
    WHERE (status IN ('collecting','synthesizing') OR EXISTS (
      SELECT 1 FROM bot_room_jobs j WHERE j.discussion_id=bot_room_discussions.id AND j.status IN ('running','checking')
    )) AND (room_id,epoch) IN (
      SELECT r.id,r.epoch FROM bot_rooms r JOIN bot_room_members m ON m.room_id=r.id AND m.epoch=r.epoch
      WHERE m.bot_id=NEW.id AND r.owner_user_id=NEW.owner_user_id);
  UPDATE bot_room_jobs SET status='cancelled',detail='Group member access changed.'
    WHERE status IN ('queued','running','checking') AND discussion_id IN (
      SELECT d.id FROM bot_room_discussions d JOIN bot_room_members m ON m.room_id=d.room_id AND m.epoch=d.epoch
      JOIN bot_rooms r ON r.id=d.room_id WHERE d.status='stopped' AND m.bot_id=NEW.id AND r.owner_user_id=NEW.owner_user_id);
END;
