-- Automations can also create a 'user' turn. Only a direct submission or a
-- delivered owner steer counts, and only for the turn that received it.
CREATE INDEX mobile_push_owner_steers ON turn_steers(turn_id, author_user_id)
WHERE status = 'delivered' AND author_user_id IS NOT NULL;

CREATE VIEW mobile_push_owner_turns AS
SELECT u.id, u.thread_id FROM turns u JOIN threads t ON t.id = u.thread_id
WHERE (u.trigger = 'user' AND u.author_user_id = t.owner_user_id
    AND coalesce(json_type(u.input,'$.humanAuthored'), json_type(u.input,'$.ownerSubmitted')) = 'true')
  OR EXISTS (
    SELECT 1 FROM turn_steers s WHERE s.turn_id = u.id AND s.thread_id = u.thread_id
      AND s.author_user_id = t.owner_user_id AND s.status = 'delivered'
      AND coalesce(json_type(s.input,'$.humanAuthored'), json_type(s.input,'$.ownerSubmitted')) = 'true'
  );

-- Match the private input receipt used by ownerBotInput. An outbound message
-- addressed to 'user' can also come from a routine or a delegated task.
CREATE VIEW mobile_push_owner_bot_turns AS
SELECT t.id, t.bot_id FROM bot_turns t JOIN bot_messages m ON m.turn_id = t.id
WHERE t.conversation_id IS NULL AND t.slack_context_epoch IS NULL AND t.routine_id IS NULL
  AND t.handoff_configuration IS NULL AND NOT t.reaction_input
  AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL AND t.hops = 0
  AND m.bot_id = t.bot_id AND m.recipient_id = t.bot_id AND m.message_key = 'input'
  AND m.sender_id = 'user' AND m.kind = 'message' AND m.exchange_id IS NULL;

DROP TRIGGER mobile_push_turn;
DROP TRIGGER mobile_push_interaction;
DROP TRIGGER mobile_push_bot_message;
DROP TRIGGER mobile_push_bot_approval;
DROP VIEW bot_started_turns;

CREATE TRIGGER mobile_push_turn AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND (NEW.status IN ('completed', 'failed')
  OR (NEW.status = 'interrupted' AND NEW.interrupt_source IS NOT 'user'))
  AND EXISTS (SELECT 1 FROM mobile_push_owner_turns WHERE id = NEW.id AND thread_id = NEW.thread_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'turn', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_interaction AFTER INSERT ON interaction_requests
WHEN NEW.status = 'pending' AND NEW.routed_to = 'human'
  AND EXISTS (SELECT 1 FROM mobile_push_owner_turns WHERE id = NEW.turn_id AND thread_id = NEW.thread_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'interaction', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_bot_message AFTER INSERT ON bot_messages
WHEN NEW.kind = 'message' AND NEW.sender_id = NEW.bot_id AND NEW.recipient_id = 'user'
  AND NEW.created_at >= strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 minute')
  AND EXISTS (SELECT 1 FROM mobile_push_owner_bot_turns WHERE id = NEW.turn_id AND bot_id = NEW.bot_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'message', NEW.id
  FROM mobile_push_routes WHERE module = 'bots' AND destination_id = NEW.bot_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

CREATE TRIGGER mobile_push_bot_approval AFTER INSERT ON bot_approvals
WHEN NEW.status = 'pending' AND NEW.created_at >= strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-1 minute')
  AND EXISTS (SELECT 1 FROM mobile_push_owner_bot_turns WHERE id = NEW.turn_id AND bot_id = NEW.bot_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'approval', NEW.id
  FROM mobile_push_routes WHERE module = 'bots' AND destination_id = NEW.bot_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;
