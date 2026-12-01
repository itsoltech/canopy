-- All view changes in a transaction share the SQLite writer reservation. Rollback
-- restores both the journal and its clock, including across nested savepoints.
CREATE VIEW canopy_bot_view_change(owner, bot, kind, entity) AS SELECT NULL,NULL,NULL,NULL WHERE false;

CREATE TRIGGER record_bot_view_change INSTEAD OF INSERT ON canopy_bot_view_change
WHEN NEW.owner IS NOT NULL AND EXISTS (SELECT 1 FROM users WHERE id=NEW.owner)
BEGIN
  INSERT INTO bot_view_clock(owner_user_id,revision) VALUES(NEW.owner,1)
  ON CONFLICT(owner_user_id) DO UPDATE SET revision=revision+1;
  INSERT INTO bot_view_changes(owner_user_id,revision,bot_id,kind,entity_id)
    SELECT NEW.owner,revision,NEW.bot,NEW.kind,NEW.entity FROM bot_view_clock WHERE owner_user_id=NEW.owner;
  DELETE FROM bot_view_changes WHERE owner_user_id=NEW.owner AND revision <= (
    SELECT revision-10000 FROM bot_view_clock WHERE owner_user_id=NEW.owner AND revision % 1000=0);
END;

-- Resolve child ownership in the committing transaction, after all input rows have been applied.
CREATE TRIGGER publish_bot_view_change AFTER DELETE ON canopy_replication_pending
WHEN OLD.action='bot_view'
BEGIN
  INSERT INTO canopy_bot_view_change
    SELECT OLD.owner_user_id,OLD.related_id,OLD.kind,OLD.entity_id WHERE OLD.owner_user_id IS NOT NULL
    UNION ALL SELECT b.owner_user_id,b.id,OLD.kind,OLD.entity_id FROM bots b
      WHERE OLD.owner_user_id IS NULL AND b.id=coalesce(OLD.related_id,
        (SELECT t.bot_id FROM bot_turns t WHERE t.id=OLD.entity_id));
END;

CREATE TRIGGER bots_view_insert AFTER INSERT ON bots
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NEW.owner_user_id,NEW.id,'reset',NEW.id);
END;

CREATE TRIGGER bots_view_update AFTER UPDATE ON bots
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NEW.owner_user_id,NEW.id,CASE WHEN OLD.moved_to IS NOT NEW.moved_to OR OLD.deleted_at IS NOT NEW.deleted_at OR (OLD.move_notes IS NULL)<>(NEW.move_notes IS NULL) OR (OLD.move_notes IS NOT NULL AND NEW.move_notes IS NOT NULL AND NOT canopy_json_equal(OLD.move_notes,NEW.move_notes)) THEN 'reset' ELSE 'bots' END,NEW.id);
END;

CREATE TRIGGER bots_view_delete AFTER DELETE ON bots
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',OLD.owner_user_id,OLD.id,'reset',OLD.id);
END;

CREATE TRIGGER bot_messages_view_insert AFTER INSERT ON bot_messages
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NEW.bot_id,'bot_messages',NEW.id);
END;

CREATE TRIGGER bot_messages_view_update AFTER UPDATE ON bot_messages
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NEW.bot_id,'bot_messages',NEW.id);
END;

CREATE TRIGGER bot_messages_view_delete AFTER DELETE ON bot_messages
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,OLD.bot_id,'bot_messages',OLD.id);
END;

CREATE TRIGGER bot_turns_view_insert AFTER INSERT ON bot_turns
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NEW.bot_id,'bot_turns',NEW.id);
END;

CREATE TRIGGER bot_turns_view_update AFTER UPDATE ON bot_turns
WHEN NOT EXISTS(SELECT 1 FROM canopy_replication_adjustments WHERE table_name='bot_turns' AND entity_id=NEW.id AND reason='capture_slack_turn_epoch')
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NEW.bot_id,CASE WHEN OLD.reply_to_bot_id IS NOT NEW.reply_to_bot_id OR OLD.remote_recipient_ref IS NOT NEW.remote_recipient_ref OR OLD.exchange_id IS NOT NEW.exchange_id THEN 'reset' ELSE 'bot_turns' END,NEW.id);
END;

CREATE TRIGGER bot_turns_view_delete AFTER DELETE ON bot_turns
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,OLD.bot_id,'bot_turns',OLD.id);
END;

CREATE TRIGGER bot_tool_calls_view_insert AFTER INSERT ON bot_tool_calls
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NULL,'bot_turns',NEW.turn_id);
END;

CREATE TRIGGER bot_tool_calls_view_update AFTER UPDATE ON bot_tool_calls
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NULL,'bot_turns',NEW.turn_id);
END;

CREATE TRIGGER bot_tool_calls_view_delete AFTER DELETE ON bot_tool_calls
BEGIN
  INSERT INTO canopy_replication_pending(action,owner_user_id,related_id,kind,entity_id)
    VALUES('bot_view',NULL,NULL,'bot_turns',OLD.turn_id);
END;

CREATE TRIGGER bot_routines_revised AFTER UPDATE OF revision ON bot_routines
WHEN OLD.revision IS NOT NEW.revision
BEGIN
  UPDATE bot_routines SET revised_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now') WHERE id=NEW.id;
END;

-- Each source reports facts at the moment it changes. Freeze all matching
-- subscriptions, their revisions and the owner's module generation in that write.
CREATE VIEW canopy_bot_trigger_occurrence(owner,event,occurrence,facts,context,hops,threads)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE false;

CREATE TRIGGER record_bot_trigger_occurrence INSTEAD OF INSERT ON canopy_bot_trigger_occurrence
WHEN NEW.owner IS NOT NULL
BEGIN
  INSERT INTO bot_trigger_events(owner_user_id,event,occurrence,facts,context,hops,generation,candidates)
  SELECT NEW.owner,NEW.event,NEW.occurrence,NEW.facts,NEW.context,max(NEW.hops,0),
    coalesce((SELECT generation FROM bot_trigger_generations WHERE owner_user_id=NEW.owner),0),
    json_group_array(DISTINCT json_object('id',r.id,'revision',r.revision))
  FROM json_each(NEW.facts,'$.scope') f
  JOIN bot_trigger_scopes s ON s.owner_user_id=NEW.owner AND s.event=NEW.event AND s.kind=f.key AND s.ref_id=f.value
  JOIN bot_routines r ON r.id=s.trigger_id
  JOIN bots b ON b.id=r.bot_id AND b.owner_user_id=NEW.owner
  WHERE r.enabled AND NOT r.auto_paused AND r.deleted_at IS NULL
    AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
    AND NOT EXISTS (SELECT 1 FROM user_settings us WHERE us.user_id=NEW.owner AND (
      coalesce(json_type(us.settings,'$.modules.enabled'),'array')<>'array'
      OR NOT EXISTS(SELECT 1 FROM json_each(coalesce(us.settings->'modules'->'enabled','["threads","bots"]'))
        WHERE type='text' AND value='bots')
      OR (NEW.threads AND NOT EXISTS(SELECT 1 FROM json_each(coalesce(us.settings->'modules'->'enabled','["threads","bots"]'))
        WHERE type='text' AND value='threads'))))
  HAVING count(*)>0
  ON CONFLICT(owner_user_id,event,occurrence) DO NOTHING;
END;

CREATE TRIGGER bot_trigger_turn_finished AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND (NEW.status IN ('completed','failed')
  OR (NEW.status='interrupted' AND NEW.interrupt_source IS NOT 'user'))
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT t.owner_user_id,'thread.turn_finished',NEW.id,
    json_object('scope',json_object('project',t.project_id,'worker',t.worker_id,'thread',t.id),
      'fields',json_object('status',NEW.status,'thread_origin',t.origin)),
    json_object('thread_id',t.id,'turn_id',NEW.id,'bot_call_id',NEW.bot_call_id),NEW.hops,1
  FROM threads t WHERE t.id=NEW.thread_id AND t.deleted_at IS NULL AND t.moved_to IS NULL
    AND t.memory_audience NOT LIKE 'conversation:%';
END;

CREATE TRIGGER bot_trigger_needs_input AFTER INSERT ON interaction_requests
WHEN NEW.status='pending' AND NEW.routed_to='human'
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT t.owner_user_id,'thread.needs_input',NEW.id,
    json_object('scope',json_object('project',t.project_id,'worker',t.worker_id,'thread',t.id),
      'fields',json_object('kind',NEW.kind,'tool_name',NEW.tool_name)),
    json_object('thread_id',t.id,'turn_id',NEW.turn_id,'request_id',NEW.id,'bot_call_id',u.bot_call_id),coalesce(u.hops,0),1
  FROM threads t LEFT JOIN turns u ON u.id=NEW.turn_id AND u.thread_id=t.id
  WHERE t.id=NEW.thread_id AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.memory_audience NOT LIKE 'conversation:%';
END;

CREATE TRIGGER bot_trigger_pr_checks AFTER INSERT ON pr_check_notes
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT t.owner_user_id,'pr.checks',NEW.id,
    json_object('scope',json_object('project',t.project_id,'repository',NEW.body->>'repository','pull_request',NEW.body->>'pull_request_id'),
      'fields',json_object('event',NEW.body->>'event','reason',nullif(NEW.body->>'reason',''),
        'failed_count',coalesce(CAST(NEW.body->'counts'->>'failed' AS INTEGER),0),'automatic',json(coalesce(NEW.body->'automatic','false')))),
    json_object('thread_id',t.id,'pull_request_id',NEW.body->>'pull_request_id','note_id',NEW.id,'number',CAST(NEW.body->>'number' AS TEXT)),NEW.hops,1
  FROM threads t WHERE t.id=NEW.thread_id AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.memory_audience NOT LIKE 'conversation:%';
END;

CREATE VIEW canopy_bot_schedule_occurrence(schedule,scheduled_for,phase,status,turn,hops)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE false;

CREATE TRIGGER record_bot_schedule_occurrence INSTEAD OF INSERT ON canopy_bot_schedule_occurrence
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT p.owner_user_id,'schedule.run',s.id || ':' || replace(rtrim(rtrim(substr(NEW.scheduled_for,1,26),'0'),'.'),'T',' ') || '+00:' || NEW.phase,
    json_object('scope',json_object('schedule',s.id,'project',s.project_id),'fields',json_object('phase',NEW.phase,'status',NEW.status)),
    json_patch(json_object('schedule_id',s.id,'scheduled_for',NEW.scheduled_for),
      json_object('thread_id',coalesce(u.thread_id,s.thread_id),'turn_id',NEW.turn)),NEW.hops,1
  FROM schedules s JOIN projects p ON p.id=s.project_id LEFT JOIN turns u ON u.id=NEW.turn
  WHERE s.id=NEW.schedule AND s.memory_audience NOT LIKE 'conversation:%'
    AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.id=coalesce(u.thread_id,s.thread_id)
      AND (t.owner_user_id<>p.owner_user_id OR t.memory_audience LIKE 'conversation:%' OR t.deleted_at IS NOT NULL OR t.moved_to IS NOT NULL));
END;

CREATE TRIGGER bot_trigger_schedule_run_insert AFTER INSERT ON schedule_runs
WHEN NEW.outcome IN ('missed','running','expired')
BEGIN
  INSERT INTO canopy_bot_schedule_occurrence VALUES (NEW.schedule_id,NEW.scheduled_for,
    CASE WHEN NEW.outcome='expired' THEN 'expired' ELSE 'skipped' END,NULL,NULL,0);
END;

CREATE TRIGGER bot_trigger_schedule_run_update AFTER UPDATE OF outcome ON schedule_runs
WHEN OLD.outcome IS NOT NEW.outcome AND NEW.outcome IN ('missed','running','expired')
BEGIN
  INSERT INTO canopy_bot_schedule_occurrence VALUES (NEW.schedule_id,NEW.scheduled_for,
    CASE WHEN NEW.outcome='expired' THEN 'expired' ELSE 'skipped' END,NULL,NULL,0);
END;

CREATE TRIGGER bot_trigger_schedule_finished AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND NEW.schedule_id IS NOT NULL AND NEW.status IN ('completed','failed','interrupted')
BEGIN
  INSERT INTO canopy_bot_schedule_occurrence SELECT schedule_id,scheduled_for,'finished',NEW.status,NEW.id,NEW.hops
    FROM schedule_runs WHERE turn_id=NEW.id LIMIT 1;
END;

CREATE TRIGGER bot_trigger_provider_limit AFTER UPDATE OF snapshot ON provider_usage
WHEN OLD.account_key IS NEW.account_key AND OLD.config_version=NEW.config_version AND NEW.provider IN (1,2,3)
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT owner,'provider.limit',receipt || ':' || replace(rtrim(rtrim(substr(NEW.observed_at,1,26),'0'),'.'),'T',' ') || '+00',
    json_object('scope',json_object('worker',NEW.worker_id,'profile',profile),
      'fields',json_object('window',window_key,'used_percent',used),
      'previous',json_object('used_percent',previous,'observed_at',
        unixepoch(substr(OLD.observed_at,1,19) || 'Z') + CAST(substr(OLD.observed_at,21,6) AS INTEGER)/1000000.0)),
    json_patch(json_object('config_version',CAST(NEW.config_version AS TEXT),'once',receipt),json_object('resets_at',reset)),0,0
  FROM (
    SELECT DISTINCT s.owner_user_id AS owner,s.ref_id AS profile,n.value->>'key' AS window_key,n.value->>'resetsAt' AS reset,
      NEW.worker_id || ':' || s.ref_id || ':' || (n.value->>'key') || ':' || coalesce(n.value->>'windowMinutes','') || ':' || coalesce(n.value->>'resetsAt','') AS receipt,
      CAST(n.value->>'usedPercent' AS REAL) AS used,
      (SELECT CAST(o.value->>'usedPercent' AS REAL) FROM json_each(OLD.snapshot,'$.windows') o
        WHERE o.value->>'key'=n.value->>'key' AND o.value->>'resetsAt' IS n.value->>'resetsAt'
          AND o.value->>'windowMinutes' IS n.value->>'windowMinutes' LIMIT 1) AS previous
    FROM workers w JOIN provider_instances i ON i.harness=CASE NEW.provider WHEN 1 THEN 'claude' WHEN 2 THEN 'codex' ELSE 'grok' END
      AND i.id=NEW.profile_id AND i.kind='native' AND i.proxy_id IS NULL
    JOIN bot_trigger_scopes s ON s.event='provider.limit' AND s.kind='profile' AND s.ref_id=i.harness || '/' || i.id
      AND (w.owner_user_id IS NULL OR w.owner_user_id=s.owner_user_id) AND (i.created_by IS NULL OR i.created_by=s.owner_user_id)
    LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
    CROSS JOIN json_each(NEW.snapshot,'$.windows') n
    WHERE w.id=NEW.worker_id AND w.archived_at IS NULL AND w.revoked_at IS NULL AND a.proxy_id IS NULL AND coalesce(a.enabled,i.all_workers)
  ) WHERE used>previous;
END;

CREATE TRIGGER bot_trigger_habit_insert AFTER INSERT ON memory_habits WHEN NEW.state='pending'
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence VALUES(NEW.owner_user_id,'habit.suggested',NEW.id || ':' || NEW.revision,
    json_object('scope',json_object('project',NEW.project_id),'fields',json_object()),json_object('habit_id',NEW.id),0,0);
END;

CREATE TRIGGER bot_trigger_habit_update AFTER UPDATE OF state,revision ON memory_habits
WHEN NEW.state='pending' AND (OLD.state IS NOT NEW.state OR OLD.revision IS NOT NEW.revision)
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence VALUES(NEW.owner_user_id,'habit.suggested',NEW.id || ':' || NEW.revision,
    json_object('scope',json_object('project',NEW.project_id),'fields',json_object()),json_object('habit_id',NEW.id),0,0);
END;

CREATE TRIGGER bot_draft_storage_changed AFTER UPDATE OF payload ON bot_composer_drafts
WHEN OLD.payload IS NOT NEW.payload
BEGIN
  UPDATE bot_composer_drafts SET attachment_ids=NULL,attachment_index_retry_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
  WHERE bot_id=NEW.bot_id;
END;

CREATE TRIGGER bot_turns_move_guard BEFORE INSERT ON bot_turns
WHEN EXISTS(SELECT 1 FROM bots WHERE id=NEW.bot_id AND moved_to IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'canopy: this bot is moving to another computer');
END;
