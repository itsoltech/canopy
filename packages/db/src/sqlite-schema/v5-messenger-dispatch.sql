CREATE INDEX bot_channel_conversations_buffered ON bot_channel_conversations (id)
  WHERE first_received_at IS NOT NULL;
CREATE INDEX bot_channel_inputs_attempted ON bot_channel_inputs (conversation_id, turn_id)
  WHERE status = 'attempted';
