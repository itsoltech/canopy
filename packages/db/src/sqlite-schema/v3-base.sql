CREATE INDEX bot_turns_pending_by_bot ON bot_turns (bot_id) WHERE status IN ('queued', 'running', 'waiting');
