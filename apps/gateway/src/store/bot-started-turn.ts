/** The initiating turn (u), independent of later steers and watches. Older linked turns lack sender metadata. */
export function botStartedTurn() {
  return `CASE WHEN u.trigger = 'bot' THEN true
    WHEN u.trigger = 'agent_bus' THEN EXISTS (
      SELECT 1 FROM interaction_requests q WHERE q.question_call_id = u.agent_call_id
        AND q.thread_id = u.thread_id AND q.answered_by_bot_id IS NOT NULL)
    WHEN u.trigger = 'linked_agent' THEN coalesce(u.input->'sender'->>'botId' <> '',
      u.input->>'sender' IS NULL AND EXISTS (
        SELECT 1 FROM computer_agent_calls c WHERE c.call_id = u.linked_call_id AND c.direction = 'incoming'
          AND c.actor_kind = 'bot' AND c.target_kind = 'thread' AND c.target_id = u.thread_id AND c.target_turn_id = u.id
          AND c.owner_user_id = (SELECT home.owner_user_id FROM threads home WHERE home.id = u.thread_id)))
    ELSE false END`;
}
