CREATE TRIGGER composer_draft_change_insert AFTER INSERT ON composer_drafts
WHEN NEW.device_id<>'send-receipt' AND NOT NEW.sent AND NEW.sending_request_id IS NULL
BEGIN
  INSERT INTO composer_draft_clock(owner_user_id, revision) VALUES (NEW.owner_user_id,1)
  ON CONFLICT(owner_user_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER composer_draft_change_update AFTER UPDATE ON composer_drafts
WHEN (OLD.device_id<>'send-receipt' AND NOT OLD.sent AND OLD.sending_request_id IS NULL)
  OR (NEW.device_id<>'send-receipt' AND NOT NEW.sent AND NEW.sending_request_id IS NULL)
BEGIN
  INSERT INTO composer_draft_clock(owner_user_id, revision) VALUES (NEW.owner_user_id,1)
  ON CONFLICT(owner_user_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER composer_draft_change_delete AFTER DELETE ON composer_drafts
WHEN OLD.device_id<>'send-receipt' AND NOT OLD.sent AND OLD.sending_request_id IS NULL
  AND EXISTS (SELECT 1 FROM users WHERE id=OLD.owner_user_id)
BEGIN
  INSERT INTO composer_draft_clock(owner_user_id, revision) VALUES (OLD.owner_user_id,1)
  ON CONFLICT(owner_user_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER thread_delete_composer_drafts AFTER UPDATE OF deleted_at ON threads
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM composer_drafts WHERE thread_id=NEW.id;
END;
CREATE TRIGGER composer_draft_sandbox_profile BEFORE UPDATE OF payload,sandbox_profile_selected,sending_request_id,send_request ON composer_drafts
WHEN OLD.sandbox_profile_selected AND NOT OLD.sent AND (
  (NEW.sending_request_id IS NOT NULL AND length(NEW.send_request) IS NOT 64)
  OR (NOT NEW.sent AND (OLD.payload IS NOT NEW.payload OR OLD.sandbox_profile_selected IS NOT NEW.sandbox_profile_selected)
      AND canopy_current_setting('canopy.sandbox_profile_draft_write') IS NOT '1'))
BEGIN
  SELECT RAISE(ABORT,'Updating or sending the draft with its sandbox profile requires a compatible gateway.');
END;

CREATE TRIGGER memory_reflection_budget_insert AFTER INSERT ON memory_reflection_settings
WHEN NEW.enabled AND NEW.last_attempt_at IS NOT NULL AND NEW.next_run_at IS NOT NULL
  AND NEW.next_run_at<canopy_timestamp_add(NEW.last_attempt_at,NEW.interval_minutes*60000)
BEGIN
  UPDATE memory_reflection_settings SET next_run_at=canopy_timestamp_add(NEW.last_attempt_at,NEW.interval_minutes*60000)
  WHERE owner_user_id=NEW.owner_user_id;
END;
CREATE TRIGGER memory_reflection_budget_update AFTER UPDATE OF enabled,interval_minutes,next_run_at ON memory_reflection_settings
WHEN NEW.enabled AND NEW.last_attempt_at IS NOT NULL AND NEW.next_run_at IS NOT NULL
  AND NEW.next_run_at<canopy_timestamp_add(NEW.last_attempt_at,NEW.interval_minutes*60000)
BEGIN
  UPDATE memory_reflection_settings SET next_run_at=canopy_timestamp_add(NEW.last_attempt_at,NEW.interval_minutes*60000)
  WHERE owner_user_id=NEW.owner_user_id;
END;

CREATE TRIGGER memory_reflection_thread_hidden AFTER UPDATE OF deleted_at,purged_at,moved_to,memory_audience ON threads
WHEN NEW.deleted_at IS NOT NULL OR NEW.purged_at IS NOT NULL OR NEW.moved_to IS NOT NULL OR NEW.memory_audience<>''
BEGIN
  DELETE FROM memory_habit_evidence WHERE thread_id=NEW.id;
END;
CREATE TRIGGER memory_reflection_turn_hidden AFTER UPDATE OF rewind_id,withdrawn ON turns
WHEN NEW.rewind_id IS NOT NULL OR NEW.withdrawn IS NOT NULL
BEGIN
  DELETE FROM memory_habit_evidence WHERE message_id IN (SELECT message_id FROM memory_reflection_checked WHERE turn_id=NEW.id);
END;
CREATE TRIGGER memory_reflection_steer_hidden AFTER UPDATE OF status ON turn_steers
WHEN OLD.status='delivered' AND NEW.status<>'delivered'
BEGIN
  DELETE FROM memory_habit_evidence WHERE message_id=NEW.id;
END;
CREATE TRIGGER memory_habit_evidence_removed AFTER DELETE ON memory_habit_evidence
BEGIN
  UPDATE memory_habits SET state='observing',revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
  WHERE id=OLD.habit_id AND state='pending' AND NOT EXISTS (
    SELECT count(*) FROM memory_habit_evidence WHERE habit_id=OLD.habit_id
      AND created_at>=strftime('%Y-%m-%dT%H:%M:%f000Z','now','-60 days')
    HAVING count(DISTINCT thread_id)>=3 AND count(DISTINCT family_id)>=2);
END;
