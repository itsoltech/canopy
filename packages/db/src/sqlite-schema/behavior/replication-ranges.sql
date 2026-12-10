-- These insert-only views expose the same allocator to store operations and journal triggers.
CREATE VIEW canopy_replication_enqueue(thread_id,kind,entity_id) AS SELECT NULL,NULL,NULL WHERE 0;
CREATE TRIGGER canopy_replication_enqueue_row INSTEAD OF INSERT ON canopy_replication_enqueue
BEGIN
  DELETE FROM thread_replication_entity_content WHERE thread_id=NEW.thread_id AND entity_key=NEW.kind||':'||NEW.entity_id;
  UPDATE thread_replication_clock SET change_version=change_version+1,head_seq=head_seq+CASE WHEN EXISTS (
    SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=thread_replication_clock.thread_id
      AND j.epoch=thread_replication_clock.epoch AND j.kind=NEW.kind AND j.entity_id=NEW.entity_id
      AND j.payload IS NULL AND j.seq>thread_replication_clock.checkpoint_seq) THEN 0 ELSE 1 END
    WHERE thread_id=NEW.thread_id;
  INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id)
    SELECT c.thread_id,c.epoch,c.head_seq,NEW.kind,NEW.entity_id FROM thread_replication_clock c
    WHERE c.thread_id=NEW.thread_id AND NOT EXISTS (
      SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=c.thread_id AND j.epoch=c.epoch
        AND j.kind=NEW.kind AND j.entity_id=NEW.entity_id AND j.payload IS NULL AND j.seq>c.checkpoint_seq);
END;

CREATE VIEW canopy_replication_seed(thread_id) AS SELECT NULL WHERE 0;
CREATE TRIGGER canopy_replication_seed_rows INSTEAD OF INSERT ON canopy_replication_seed
BEGIN
  INSERT INTO thread_replication_journal(thread_id,epoch,seq,kind,entity_id)
    WITH RECURSIVE chain(thread_id,upto_seq,level) AS (
      SELECT NEW.thread_id,NULL,0
      UNION ALL SELECT t.fork_source_thread_id,u.last_seq,c.level+1 FROM chain c
        JOIN threads t ON t.id=c.thread_id JOIN turns u ON u.id=t.fork_after_turn_id
    ), candidates(kind,id) AS (
      SELECT 'thread',NEW.thread_id
      UNION SELECT 'turn',u.id FROM chain c JOIN turns u ON u.thread_id=c.thread_id
        WHERE (c.level=0 OR u.status<>'queued') AND (c.upto_seq IS NULL OR u.last_seq<=c.upto_seq)
      UNION SELECT 'item',i.item_id FROM chain c JOIN thread_items i ON i.thread_id=c.thread_id
        WHERE c.upto_seq IS NULL OR i.first_seq<=c.upto_seq
      UNION SELECT 'notice',CAST(seq AS TEXT) FROM thread_events WHERE thread_id=NEW.thread_id AND kind='notice'
      UNION SELECT 'interaction',id FROM interaction_requests WHERE thread_id=NEW.thread_id AND status='pending'
      UNION SELECT 'steer',id FROM turn_steers WHERE thread_id=NEW.thread_id
      UNION SELECT 'goal',thread_id FROM goals WHERE thread_id=NEW.thread_id
      UNION SELECT 'delivery',id FROM agent_bus_calls WHERE source_thread_id=NEW.thread_id
      UNION SELECT kind,entity_id FROM thread_replication_seed_entities WHERE thread_id=NEW.thread_id
    )
    SELECT c.thread_id,c.epoch,c.head_seq+row_number() OVER (ORDER BY kind<>'thread',kind,id),kind,id
      FROM candidates e JOIN thread_replication_clock c ON c.thread_id=NEW.thread_id
      WHERE NOT EXISTS (SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=c.thread_id AND j.epoch=c.epoch
        AND j.kind=e.kind AND j.entity_id=e.id AND j.payload IS NULL);
  UPDATE thread_replication_clock SET head_seq=head_seq+changes(),change_version=change_version+changes()
    WHERE thread_id=NEW.thread_id;
END;

CREATE TRIGGER thread_replication_validate_floor_insert BEFORE INSERT ON thread_replication_clock
WHEN NEW.replay_floor_seq > NEW.head_seq
BEGIN SELECT RAISE(ABORT,'invalid thread replication replay floor'); END;

CREATE TRIGGER thread_replication_validate_floor_update BEFORE UPDATE ON thread_replication_clock
WHEN NEW.epoch=OLD.epoch AND NEW.replay_floor_seq > NEW.head_seq
BEGIN SELECT RAISE(ABORT,'invalid thread replication replay floor'); END;

CREATE TRIGGER thread_replication_checkpoint_epoch AFTER UPDATE OF epoch ON thread_replication_clock
WHEN NEW.epoch <> OLD.epoch
BEGIN
  UPDATE thread_replication_clock SET checkpoint_seq=0,replay_floor_seq=0 WHERE thread_id=NEW.thread_id;
  DELETE FROM thread_replication_entity_content WHERE thread_id=NEW.thread_id;
END;

CREATE VIEW canopy_replication_change(thread_id,kind,entity_id) AS SELECT NULL,NULL,NULL WHERE 0;
CREATE TRIGGER canopy_replication_history_reset INSTEAD OF INSERT ON canopy_replication_change
WHEN NEW.kind='history_reset'
BEGIN
  UPDATE thread_replication_clock SET epoch=canopy_random_uuid(),head_seq=0,checkpoint_seq=0,replay_floor_seq=0,
    legacy_ready=0 WHERE thread_id=NEW.thread_id;
  INSERT INTO canopy_replication_seed VALUES(NEW.thread_id);
END;

CREATE TRIGGER canopy_replication_entity_changed INSTEAD OF INSERT ON canopy_replication_change
WHEN NEW.kind<>'history_reset'
BEGIN
  INSERT INTO canopy_replication_enqueue VALUES(NEW.thread_id,NEW.kind,
    CASE WHEN NEW.kind IN ('thread','goal') THEN NEW.thread_id ELSE NEW.entity_id END);
  INSERT INTO canopy_replication_enqueue SELECT NEW.thread_id,'thread',NEW.thread_id WHERE NEW.kind<>'thread';
END;

CREATE TRIGGER thread_replication_change AFTER INSERT ON computer_thread_changes
WHEN NEW.entity_kind IS NOT 'thread_controls'
BEGIN
  INSERT INTO canopy_replication_change(thread_id,kind,entity_id)
    WITH RECURSIVE affected(id) AS (
      SELECT t.id FROM threads t WHERE t.owner_user_id=NEW.owner_user_id AND (
        t.id=NEW.thread_id OR (NEW.thread_id IS NULL AND (
          (NEW.entity_kind='workers' AND t.worker_id=NEW.entity_id)
          OR (NEW.entity_kind='projects' AND t.project_id=NEW.entity_id)
          OR (NEW.entity_kind='project_workspaces' AND t.workspace_id=NEW.entity_id))))
      UNION SELECT t.id FROM threads t JOIN affected a ON t.fork_source_thread_id=a.id WHERE t.owner_user_id=NEW.owner_user_id
    )
    SELECT a.id,CASE NEW.entity_kind WHEN 'thread_items' THEN 'item' WHEN 'turns' THEN 'turn'
      WHEN 'thread_events' THEN 'notice' WHEN 'interaction_requests' THEN 'interaction' WHEN 'goals' THEN 'goal'
      WHEN 'turn_steers' THEN 'steer' WHEN 'agent_bus_calls' THEN 'delivery' WHEN 'history_reset' THEN 'history_reset'
      ELSE 'thread' END,NEW.entity_id
    FROM affected a JOIN thread_replication_clock c ON c.thread_id=a.id ORDER BY a.id;
END;

CREATE VIEW canopy_replication_touch(thread_id,kind,entity_id) AS SELECT NULL,NULL,NULL WHERE 0;
CREATE TRIGGER canopy_replication_touch_tree INSTEAD OF INSERT ON canopy_replication_touch
BEGIN
  INSERT INTO canopy_replication_enqueue
    WITH RECURSIVE descendants(id) AS (
      SELECT NEW.thread_id
      UNION SELECT t.id FROM threads t JOIN descendants d ON t.fork_source_thread_id=d.id
    ) SELECT d.id,NEW.kind,NEW.entity_id FROM descendants d JOIN thread_replication_clock c ON c.thread_id=d.id ORDER BY d.id;
END;
