-- Each insert into one of these views invokes a single SQL trigger program in the source
-- writer's transaction. Capturing the affected IDs before modifying the indexed arrays
-- preserves the transitive closure even when deleting evidence removes its index entries.
CREATE VIEW canopy_slack_requeue(route,channel,ids) AS SELECT NULL,NULL,NULL WHERE false;
CREATE TRIGGER reschedule_slack_context INSTEAD OF INSERT ON canopy_slack_requeue
BEGIN
  UPDATE slack_channel_context_messages SET change_no=s.head+i.key+1
    FROM json_each(NEW.ids) i JOIN slack_channel_contexts s ON s.route_id=NEW.route AND s.channel_id=NEW.channel
    WHERE slack_channel_context_messages.route_id=NEW.route AND slack_channel_context_messages.channel_id=NEW.channel
      AND message_id=i.value;
  UPDATE slack_channel_contexts SET head=head+json_array_length(NEW.ids)
    WHERE route_id=NEW.route AND channel_id=NEW.channel;
END;

CREATE VIEW canopy_slack_remove_dependencies(route,channel,affected,stale,corrected) AS SELECT NULL,NULL,NULL,NULL,NULL WHERE false;
CREATE TRIGGER slack_remove_dependencies INSTEAD OF INSERT ON canopy_slack_remove_dependencies
BEGIN
  UPDATE slack_channel_context_messages SET deleted=1,text='',reply_sources='[]'
    WHERE route_id=NEW.route AND channel_id=NEW.channel AND own_reply
      AND message_id IN (SELECT value FROM json_each(NEW.affected) EXCEPT SELECT value FROM json_each(NEW.stale));

  INSERT INTO canopy_slack_requeue(route,channel,ids)
    WITH invalid_topics AS MATERIALIZED (
      SELECT DISTINCT id FROM slack_topics_dependencies WHERE route_id=NEW.route AND channel_id=NEW.channel
        AND value IN (SELECT value FROM json_each(NEW.affected))
    ), survivors(id) AS (
      SELECT d.value FROM invalid_topics t JOIN slack_topics_dependencies d
        ON d.route_id=NEW.route AND d.channel_id=NEW.channel AND d.id=t.id
      EXCEPT SELECT value FROM json_each(NEW.affected)
    )
    SELECT NEW.route,NEW.channel,json_group_array(m.message_id ORDER BY m.message_id IS NEW.corrected,m.change_no)
    FROM slack_channel_context_messages m JOIN slack_channel_contexts s USING(route_id,channel_id)
    WHERE m.route_id=NEW.route AND m.channel_id=NEW.channel AND NOT m.deleted
      AND ((m.change_no<=s.cursor AND m.message_id IN (SELECT id FROM survivors)) OR m.message_id=NEW.corrected)
    HAVING count(*)>0 AND EXISTS (SELECT 1 FROM invalid_topics);

  DELETE FROM slack_channel_topics WHERE route_id=NEW.route AND channel_id=NEW.channel AND id IN (
    SELECT id FROM slack_topics_dependencies WHERE route_id=NEW.route AND channel_id=NEW.channel
      AND value IN (SELECT value FROM json_each(NEW.affected)));
END;

CREATE VIEW canopy_slack_invalidate(route,channel,stale,corrected) AS SELECT NULL,NULL,NULL,NULL WHERE false;
CREATE TRIGGER invalidate_slack_context_sources INSTEAD OF INSERT ON canopy_slack_invalidate
BEGIN
  INSERT INTO canopy_slack_remove_dependencies
    WITH RECURSIVE affected(id) AS (
      SELECT value FROM json_each(NEW.stale) UNION
      SELECT d.message_id FROM affected a JOIN slack_context_reply_sources d
        ON d.route_id=NEW.route AND d.channel_id=NEW.channel AND d.value=a.id
    )
    SELECT NEW.route,NEW.channel,json_group_array(id),NEW.stale,NEW.corrected FROM affected;
END;

CREATE VIEW canopy_slack_reset(route,channel,removed_authors,reset_buffer) AS SELECT NULL,NULL,NULL,NULL WHERE false;
CREATE TRIGGER reset_slack_context INSTEAD OF INSERT ON canopy_slack_reset
BEGIN
  UPDATE slack_channel_contexts SET epoch=epoch+1,
    cursor=CASE WHEN NEW.removed_authors IS NULL THEN head ELSE cursor END,next_analysis_at='-infinity'
    WHERE route_id=NEW.route AND channel_id=NEW.channel;

  UPDATE slack_channel_context_messages SET deleted=1,text='',reply_sources='[]'
    WHERE route_id=NEW.route AND channel_id=NEW.channel AND NOT deleted
      AND (NEW.removed_authors IS NULL OR author_id IN (SELECT value FROM json_each(NEW.removed_authors)));
  UPDATE bot_channel_messages SET deleted=1,slack_file_ids='[]'
    WHERE NEW.reset_buffer AND state IN ('buffered','attempted') AND NOT deleted
      AND conversation_id IN (SELECT id FROM bot_channel_conversations WHERE route_id=NEW.route AND channel_id=NEW.channel)
      AND (NEW.removed_authors IS NULL OR author_id IN (SELECT value FROM json_each(NEW.removed_authors)));

  DELETE FROM slack_channel_topics WHERE route_id=NEW.route AND channel_id=NEW.channel AND NEW.removed_authors IS NULL;
  INSERT INTO canopy_slack_invalidate
    SELECT NEW.route,NEW.channel,json_group_array(message_id),NULL FROM slack_channel_context_messages
    WHERE route_id=NEW.route AND channel_id=NEW.channel
      AND author_id IN (SELECT value FROM json_each(NEW.removed_authors)) HAVING NEW.removed_authors IS NOT NULL;
END;

CREATE TRIGGER sync_slack_route_context_insert AFTER INSERT ON bot_channel_routes
WHEN NEW.channel_context AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO slack_channel_contexts(route_id,channel_id) SELECT NEW.id,atom FROM json_tree(NEW.channel_ids)
    WHERE type='text' AND atom REGEXP '^[CG][A-Z0-9]{1,79}$' ON CONFLICT(route_id,channel_id) DO NOTHING;
END;

CREATE TRIGGER sync_slack_route_context AFTER UPDATE OF channel_context,channel_ids,user_ids,deleted_at ON bot_channel_routes
BEGIN
  INSERT INTO canopy_slack_reset
    WITH removed(author) AS (
      SELECT atom FROM json_tree(OLD.user_ids) WHERE type IN ('text','null') EXCEPT
      SELECT atom FROM json_tree(NEW.user_ids) WHERE type IN ('text','null')
    ), decisions AS (
      SELECT channel_id,CASE
        WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR (
          channel_id IN (SELECT atom FROM json_tree(OLD.channel_ids) WHERE type IN ('text','null')) AND
          channel_id NOT IN (SELECT atom FROM json_tree(NEW.channel_ids) WHERE type IN ('text','null'))) THEN 'full'
        WHEN OLD.channel_context IS NOT NEW.channel_context THEN 'context'
        WHEN EXISTS (SELECT 1 FROM removed) THEN 'authors' END AS reason
      FROM slack_channel_contexts WHERE route_id=NEW.id
    )
    SELECT NEW.id,channel_id,CASE WHEN reason='authors' THEN (SELECT json_group_array(author) FROM removed) END,
      reason<>'context' FROM decisions WHERE reason IS NOT NULL ORDER BY channel_id;
  INSERT INTO slack_channel_contexts(route_id,channel_id) SELECT NEW.id,atom FROM json_tree(NEW.channel_ids)
    WHERE NEW.channel_context AND NEW.deleted_at IS NULL AND type='text' AND atom REGEXP '^[CG][A-Z0-9]{1,79}$'
    ON CONFLICT(route_id,channel_id) DO NOTHING;
END;

CREATE TRIGGER reset_unavailable_slack_account AFTER UPDATE OF enabled,deleted_at,revision,status ON messenger_accounts
WHEN (OLD.enabled AND NOT NEW.enabled) OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  OR OLD.revision<>NEW.revision OR (OLD.status IS NOT NEW.status AND NEW.status IN ('needs_authorization','needs_reconnect','disconnected'))
BEGIN
  INSERT INTO canopy_slack_reset
    SELECT s.route_id,s.channel_id,NULL,1 FROM slack_channel_contexts s JOIN bot_channel_routes r ON r.id=s.route_id
    WHERE r.account_id=NEW.id ORDER BY s.route_id,s.channel_id;
END;

CREATE TRIGGER capture_slack_turn_epoch AFTER INSERT ON bot_turns WHEN NEW.conversation_id IS NOT NULL
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('bot_turns',NEW.id,'capture_slack_turn_epoch');
  UPDATE bot_turns SET slack_context_epoch=(SELECT s.epoch FROM bot_channel_conversations c
    JOIN slack_channel_contexts s USING(route_id,channel_id) WHERE c.id=NEW.conversation_id)
    WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments
    WHERE table_name='bot_turns' AND entity_id=NEW.id AND reason='capture_slack_turn_epoch';
END;
