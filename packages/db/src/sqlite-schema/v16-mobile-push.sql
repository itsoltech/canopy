-- A bot can send into an existing user thread. Only the turn started by that call is quiet.
CREATE INDEX computer_agent_bot_turn_origin ON computer_agent_calls(target_turn_id)
WHERE direction = 'incoming' AND actor_kind = 'bot' AND target_kind = 'thread';

CREATE VIEW bot_started_turns AS
SELECT u.id FROM turns u
WHERE u.trigger = 'bot' OR (u.trigger = 'agent_bus' AND EXISTS (
  SELECT 1 FROM interaction_requests q WHERE q.question_call_id = u.agent_call_id
    AND q.thread_id = u.thread_id AND q.answered_by_bot_id IS NOT NULL
)) OR (u.trigger = 'linked_agent' AND coalesce(u.input->'sender'->>'botId' <> '',
  u.input->>'sender' IS NULL AND EXISTS (
    SELECT 1 FROM computer_agent_calls c
    WHERE c.direction = 'incoming' AND c.actor_kind = 'bot' AND c.target_kind = 'thread'
      AND c.target_turn_id = u.id AND c.target_id = u.thread_id AND c.call_id = u.linked_call_id
      AND c.owner_user_id = (SELECT t.owner_user_id FROM threads t WHERE t.id = u.thread_id)
  )
));

DROP TRIGGER mobile_push_turn;
CREATE TRIGGER mobile_push_turn AFTER UPDATE OF status ON turns
WHEN OLD.status IS NOT NEW.status AND (NEW.status IN ('completed', 'failed')
  OR (NEW.status = 'interrupted' AND NEW.interrupt_source IS NOT 'user'))
  AND NOT EXISTS (SELECT 1 FROM bot_started_turns WHERE id = NEW.id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'turn', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;

DROP TRIGGER mobile_push_interaction;
CREATE TRIGGER mobile_push_interaction AFTER INSERT ON interaction_requests
WHEN NEW.status = 'pending' AND NEW.routed_to = 'human'
  AND NOT EXISTS (SELECT 1 FROM bot_started_turns WHERE id = NEW.turn_id)
BEGIN
  INSERT INTO mobile_push_outbox (device_id, registration_id, owner_user_id, destination_id, event_kind, event_id)
  SELECT device_id, registration_id, owner_user_id, destination_id, 'interaction', NEW.id
  FROM mobile_push_routes WHERE module = 'threads' AND destination_id = NEW.thread_id
  ON CONFLICT (registration_id, event_kind, event_id) DO NOTHING;
END;
