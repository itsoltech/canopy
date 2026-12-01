ALTER TABLE bot_messages ADD COLUMN messenger_label text, ADD COLUMN messenger_body text;
ALTER TABLE bot_channel_messages ADD COLUMN author_name text;
CREATE INDEX bot_channel_inputs_applied_turn ON bot_channel_inputs(turn_id) WHERE status='applied';
CREATE INDEX bot_channel_messages_source ON bot_channel_messages(conversation_id,source_message_id);

-- Preserve the journal ID and sequence of each historical receipt. Older batches
-- have a single timeline position, so keep their members in receipt order.
WITH originals AS (
  SELECT i.id,i.turn_id,m.author_id,m.id AS ordinal,m.received_at,
    coalesce((SELECT string_agg(substr(p.text,strpos(p.text,chr(10))+1),'' ORDER BY p.id)
      FROM bot_channel_messages p WHERE p.conversation_id=m.conversation_id AND p.source_message_id=m.source_message_id
      HAVING count(*)>1),nullif(m.text,''),'Attachment') AS body,
    concat_ws(' · ',initcap(a.provider),CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || c.channel_id,
      CASE WHEN c.thread_id<>'' THEN 'thread ' || c.thread_id END) AS source
  FROM bot_channel_inputs i JOIN bot_channel_messages m ON m.input_id=i.id AND m.conversation_id=i.conversation_id
  JOIN bot_channel_conversations c ON c.id=i.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
  JOIN messenger_accounts a ON a.id=r.account_id
  WHERE i.status='applied' AND m.message_id=m.source_message_id || ':0'
), batches AS (
  SELECT id,turn_id,source,
    CASE WHEN count(DISTINCT author_id)=1 THEN min(author_id) END AS actor,
    CASE WHEN count(DISTINCT author_id)=1 THEN string_agg(body,E'\n' ORDER BY received_at,ordinal)
      ELSE string_agg(author_id || ' · ' || body,E'\n' ORDER BY received_at,ordinal) END AS body
  FROM originals GROUP BY id,turn_id,source
), anchors AS (
  SELECT b.*,coalesce(receipt.id,raw.id) AS anchor,
    coalesce(nullif(regexp_replace(receipt.text,'^Received (a|[0-9]+) ([^ ]+) messages?',E'\\2'),''),b.source) AS label
  FROM batches b JOIN bot_turns t ON t.id=b.turn_id
  LEFT JOIN bot_messages receipt ON receipt.turn_id=b.turn_id AND receipt.sender_id='activity'
    AND receipt.message_key='activity:received:' || b.id::text
  LEFT JOIN bot_messages raw ON raw.turn_id=b.turn_id AND raw.sender_id='channel'
    AND raw.message_key=CASE WHEN t.client_request_id='messenger:' || b.id::text THEN 'input' ELSE 'steer:' || b.id::text END
)
UPDATE bot_messages m SET kind='message',recipient_id=m.bot_id::text,
  text=CASE WHEN m.sender_id='activity' THEN a.body ELSE m.text END,
  -- An input from before receipts existed must retain its original model transcript.
  messenger_body=CASE WHEN m.sender_id='channel' THEN a.body END,
  messenger_label=concat_ws(' · ',a.actor,a.label)
FROM anchors a WHERE m.id=a.anchor;

WITH sent AS (
  SELECT o.text,coalesce(receipt.id,answer.id) AS anchor,
    coalesce(regexp_replace(receipt.text,'^Replied on ',''),
      concat_ws(' · ',initcap(a.provider),CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || o.channel_id,
        CASE WHEN o.thread_id<>'' THEN 'thread ' || o.thread_id END)) AS label
  FROM messenger_outbound o JOIN bot_channel_conversations c ON c.id=o.conversation_id
  JOIN messenger_accounts a ON a.id=o.account_id
  LEFT JOIN bot_messages receipt ON receipt.turn_id=o.turn_id AND receipt.message_key='activity:sent' AND receipt.sender_id='activity'
  LEFT JOIN bot_messages answer ON answer.turn_id=o.turn_id AND answer.message_key='answer' AND answer.kind='message'
  WHERE o.status='sent'
)
UPDATE bot_messages m SET kind='message',recipient_id='channel',text=coalesce(nullif(s.text,''),'Attachment'),messenger_label=s.label
FROM sent s WHERE m.id=s.anchor;

UPDATE bot_messages AS m SET messenger_label='Canopy · from ' || initcap(a.provider) || ' · ' ||
  CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || c.channel_id || CASE WHEN c.thread_id<>'' THEN ' · thread ' || c.thread_id ELSE '' END
FROM bot_turns n JOIN bot_turns t ON n.bot_id=t.bot_id AND n.client_request_id='messenger-notify:' || t.id::text
JOIN bot_channel_conversations c ON c.id=t.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
JOIN messenger_accounts a ON a.id=r.account_id WHERE n.id=m.turn_id AND m.message_key='notify';

UPDATE bot_view_clock SET epoch=gen_random_uuid();
