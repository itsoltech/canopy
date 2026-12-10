CREATE TRIGGER agent_memory_initial_revision
AFTER INSERT ON agent_memory_scopes WHEN NEW.revision = 0
BEGIN
  UPDATE canopy_sqlite_counters SET value = value + 1 WHERE name = 'agent_memory_revision';
  UPDATE agent_memory_scopes SET revision = (SELECT value FROM canopy_sqlite_counters WHERE name = 'agent_memory_revision')
  WHERE owner_user_id = NEW.owner_user_id AND scope_key = NEW.scope_key;
END;

INSERT INTO slack_context_reply_sources (route_id, channel_id, message_id, value)
  SELECT DISTINCT s.route_id, s.channel_id, s.message_id, e.atom FROM slack_channel_context_messages s, json_tree(s.reply_sources) e
  WHERE e.type = 'text' AND s.own_reply AND NOT s.deleted;

CREATE TRIGGER slack_context_reply_sources_insert AFTER INSERT ON slack_channel_context_messages
BEGIN
  INSERT INTO slack_context_reply_sources (route_id, channel_id, message_id, value)
  SELECT DISTINCT NEW.route_id, NEW.channel_id, NEW.message_id, e.atom FROM json_tree(NEW.reply_sources) e
  WHERE e.type = 'text' AND NEW.own_reply AND NOT NEW.deleted;
END;

CREATE TRIGGER slack_context_reply_sources_update AFTER UPDATE OF route_id, channel_id, message_id, reply_sources, own_reply, deleted ON slack_channel_context_messages
BEGIN
  DELETE FROM slack_context_reply_sources WHERE route_id = NEW.route_id AND channel_id = NEW.channel_id AND message_id = NEW.message_id;
  INSERT INTO slack_context_reply_sources (route_id, channel_id, message_id, value)
  SELECT DISTINCT NEW.route_id, NEW.channel_id, NEW.message_id, e.atom FROM json_tree(NEW.reply_sources) e
  WHERE e.type = 'text' AND NEW.own_reply AND NOT NEW.deleted;
END;

INSERT INTO slack_topics_dependencies (route_id, channel_id, id, value)
  SELECT DISTINCT s.route_id, s.channel_id, s.id, e.atom FROM slack_channel_topics s, json_tree(s.dependencies) e
  WHERE e.type = 'text';

CREATE TRIGGER slack_topics_dependencies_insert AFTER INSERT ON slack_channel_topics
BEGIN
  INSERT INTO slack_topics_dependencies (route_id, channel_id, id, value)
  SELECT DISTINCT NEW.route_id, NEW.channel_id, NEW.id, e.atom FROM json_tree(NEW.dependencies) e
  WHERE e.type = 'text';
END;

CREATE TRIGGER slack_topics_dependencies_update AFTER UPDATE OF route_id, channel_id, id, dependencies ON slack_channel_topics
BEGIN
  DELETE FROM slack_topics_dependencies WHERE route_id = NEW.route_id AND channel_id = NEW.channel_id AND id = NEW.id;
  INSERT INTO slack_topics_dependencies (route_id, channel_id, id, value)
  SELECT DISTINCT NEW.route_id, NEW.channel_id, NEW.id, e.atom FROM json_tree(NEW.dependencies) e
  WHERE e.type = 'text';
END;

INSERT INTO thread_transfers_committed_family (id, value)
  SELECT DISTINCT s.id, e.atom FROM thread_transfers s, json_tree(s.family) e
  WHERE e.type = 'text' AND s.state IN ('committed','done');

CREATE TRIGGER thread_transfers_committed_family_insert AFTER INSERT ON thread_transfers
BEGIN
  INSERT INTO thread_transfers_committed_family (id, value)
  SELECT DISTINCT NEW.id, e.atom FROM json_tree(NEW.family) e
  WHERE e.type = 'text' AND NEW.state IN ('committed','done');
END;

CREATE TRIGGER thread_transfers_committed_family_update AFTER UPDATE OF id, family, state ON thread_transfers
BEGIN
  DELETE FROM thread_transfers_committed_family WHERE id = NEW.id;
  INSERT INTO thread_transfers_committed_family (id, value)
  SELECT DISTINCT NEW.id, e.atom FROM json_tree(NEW.family) e
  WHERE e.type = 'text' AND NEW.state IN ('committed','done');
END;

INSERT INTO canopy_slack_topic_keys (route_id,channel_id,id) SELECT t.route_id, t.channel_id, t.id FROM slack_channel_topics t;
  INSERT INTO slack_topics_search(rowid, route_id,channel_id,id,content)
  SELECT k.row_id, t.route_id, t.channel_id, t.id,
    t.title || ' ' || coalesce((SELECT group_concat(value,' ') FROM json_each(t.aliases)), '') || ' ' || t.summary
  FROM canopy_slack_topic_keys k JOIN slack_channel_topics t ON t.route_id=k.route_id AND t.channel_id=k.channel_id AND t.id=k.id;

CREATE TRIGGER slack_topics_search_insert AFTER INSERT ON slack_channel_topics
BEGIN
  INSERT INTO canopy_slack_topic_keys (route_id,channel_id,id) SELECT NEW.route_id, NEW.channel_id, NEW.id;
  INSERT INTO slack_topics_search(rowid, route_id,channel_id,id,content)
  SELECT k.row_id, NEW.route_id, NEW.channel_id, NEW.id,
    NEW.title || ' ' || coalesce((SELECT group_concat(value,' ') FROM json_each(NEW.aliases)), '') || ' ' || NEW.summary
  FROM canopy_slack_topic_keys k WHERE NEW.route_id=k.route_id AND NEW.channel_id=k.channel_id AND NEW.id=k.id;
END;

CREATE TRIGGER slack_topics_search_update AFTER UPDATE OF route_id,channel_id,id,title,aliases,summary ON slack_channel_topics
BEGIN
  DELETE FROM slack_topics_search WHERE rowid = (
    SELECT row_id FROM canopy_slack_topic_keys
    WHERE route_id = OLD.route_id AND channel_id = OLD.channel_id AND id = OLD.id
  );
  DELETE FROM canopy_slack_topic_keys WHERE route_id = OLD.route_id AND channel_id = OLD.channel_id AND id = OLD.id;
  INSERT INTO canopy_slack_topic_keys (route_id,channel_id,id) SELECT NEW.route_id, NEW.channel_id, NEW.id;
  INSERT INTO slack_topics_search(rowid, route_id,channel_id,id,content)
  SELECT k.row_id, NEW.route_id, NEW.channel_id, NEW.id,
    NEW.title || ' ' || coalesce((SELECT group_concat(value,' ') FROM json_each(NEW.aliases)), '') || ' ' || NEW.summary
  FROM canopy_slack_topic_keys k WHERE NEW.route_id=k.route_id AND NEW.channel_id=k.channel_id AND NEW.id=k.id;
END;

CREATE TRIGGER slack_topics_search_delete AFTER DELETE ON slack_channel_topics
BEGIN
  DELETE FROM slack_topics_search WHERE rowid = (
    SELECT row_id FROM canopy_slack_topic_keys
    WHERE route_id = OLD.route_id AND channel_id = OLD.channel_id AND id = OLD.id
  );
  DELETE FROM canopy_slack_topic_keys WHERE route_id = OLD.route_id AND channel_id = OLD.channel_id AND id = OLD.id;
END;
