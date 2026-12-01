-- 0244: discard OAuth states only for accounts whose original MCP endpoint is being retired.
DELETE FROM connector_oauth_states WHERE account_id IN (
  SELECT id FROM connector_accounts WHERE connector_type='atlassian'
    AND url IN ('https://mcp.atlassian.com/v1/mcp','https://mcp.atlassian.com/v1/mcp/'));
UPDATE connector_accounts SET url='https://mcp.atlassian.com/v2/mcp',transport='http',credentials=NULL,
  legacy_headers='{}',tools='[]',error=NULL,
  status=CASE WHEN status='disconnected' THEN 'disconnected' ELSE 'needs_reconnect' END,
  revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
WHERE connector_type='atlassian' AND url IN ('https://mcp.atlassian.com/v1/mcp','https://mcp.atlassian.com/v1/mcp/');

-- 0245: channel history is limited to previously admitted and reconstructable Telegram messages.
WITH saved AS (
  SELECT r.id AS route_id,c.channel_id,CAST(m.source_message_id AS INTEGER) AS message_id,m.author_id,
    min(m.provider_timestamp) AS provider_timestamp,
    CASE WHEN count(*)=1 THEN min(m.text)
      ELSE group_concat(canopy_v2_unwrap_part(m.text),'' ORDER BY m.id) END AS text
  FROM messenger_accounts a
  JOIN bot_channel_routes r ON r.account_id=a.id AND r.owner_user_id=a.owner_user_id
  JOIN bots b ON b.id=r.bot_id AND b.owner_user_id=r.owner_user_id
  JOIN bot_channel_conversations c ON c.route_id=r.id AND NOT c.direct
  JOIN bot_channel_messages m ON m.conversation_id=c.id AND m.author_id IN (SELECT atom FROM json_tree(r.user_ids))
  WHERE a.provider='telegram' AND a.deleted_at IS NULL AND r.deleted_at IS NULL AND b.deleted_at IS NULL
    AND c.channel_id IN (SELECT atom FROM json_tree(r.channel_ids)) AND c.channel_id REGEXP '^-[1-9][0-9]*$'
    AND m.source_message_id REGEXP '^[1-9][0-9]{0,9}$' AND CAST(m.source_message_id AS INTEGER)<=2147483647
  GROUP BY r.id,c.channel_id,m.source_message_id,m.author_id
  HAVING NOT max(m.deleted)
    AND NOT (max(m.source_edited) AND max(m.state<>'buffered' OR m.input_id IS NOT NULL))
)
INSERT INTO telegram_channel_history(route_id,channel_id,message_id,author_id,text,provider_timestamp)
  SELECT route_id,channel_id,message_id,author_id,substr(text,1,4096),provider_timestamp FROM saved;

-- 0246: retain original journal ids and sequences, including raw channel inputs used in the model transcript.
WITH originals AS (
  SELECT i.id,i.turn_id,m.author_id,m.id AS ordinal,m.received_at,
    coalesce((SELECT group_concat(substr(p.text,instr(p.text,char(10))+1),'' ORDER BY p.id)
      FROM bot_channel_messages p WHERE p.conversation_id=m.conversation_id AND p.source_message_id=m.source_message_id
      HAVING count(*)>1),nullif(m.text,''),'Attachment') AS body,
    concat_ws(' · ',upper(substr(a.provider,1,1))||substr(a.provider,2),
      CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || c.channel_id,
      CASE WHEN c.thread_id<>'' THEN 'thread ' || c.thread_id END) AS source
  FROM bot_channel_inputs i JOIN bot_channel_messages m ON m.input_id=i.id AND m.conversation_id=i.conversation_id
  JOIN bot_channel_conversations c ON c.id=i.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
  JOIN messenger_accounts a ON a.id=r.account_id
  WHERE i.status='applied' AND m.message_id=m.source_message_id || ':0'
), batches AS (
  SELECT id,turn_id,source,
    CASE WHEN count(DISTINCT author_id)=1 THEN min(author_id) END AS actor,
    CASE WHEN count(DISTINCT author_id)=1 THEN group_concat(body,char(10) ORDER BY received_at,ordinal)
      ELSE group_concat(author_id || ' · ' || body,char(10) ORDER BY received_at,ordinal) END AS body
  FROM originals GROUP BY id,turn_id,source
), anchors AS (
  SELECT b.*,coalesce(receipt.id,raw.id) AS anchor,
    coalesce(nullif(canopy_v2_receipt_label(receipt.text),''),b.source) AS label
  FROM batches b JOIN bot_turns t ON t.id=b.turn_id
  LEFT JOIN bot_messages receipt ON receipt.turn_id=b.turn_id AND receipt.sender_id='activity'
    AND receipt.message_key='activity:received:' || b.id
  LEFT JOIN bot_messages raw ON raw.turn_id=b.turn_id AND raw.sender_id='channel'
    AND raw.message_key=CASE WHEN t.client_request_id='messenger:' || b.id THEN 'input' ELSE 'steer:' || b.id END
)
UPDATE bot_messages AS m SET kind='message',recipient_id=m.bot_id,
  text=CASE WHEN m.sender_id='activity' THEN a.body ELSE m.text END,
  messenger_body=CASE WHEN m.sender_id='channel' THEN a.body END,
  messenger_label=concat_ws(' · ',a.actor,a.label)
FROM anchors a WHERE m.id=a.anchor;

WITH sent AS (
  SELECT o.text,coalesce(receipt.id,answer.id) AS anchor,
    coalesce(CASE WHEN substr(receipt.text,1,11)='Replied on ' THEN substr(receipt.text,12) ELSE receipt.text END,
      concat_ws(' · ',upper(substr(a.provider,1,1))||substr(a.provider,2),
        CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || o.channel_id,
        CASE WHEN o.thread_id<>'' THEN 'thread ' || o.thread_id END)) AS label
  FROM messenger_outbound o JOIN bot_channel_conversations c ON c.id=o.conversation_id
  JOIN messenger_accounts a ON a.id=o.account_id
  LEFT JOIN bot_messages receipt ON receipt.turn_id=o.turn_id AND receipt.message_key='activity:sent' AND receipt.sender_id='activity'
  LEFT JOIN bot_messages answer ON answer.turn_id=o.turn_id AND answer.message_key='answer' AND answer.kind='message'
  WHERE o.status='sent'
)
UPDATE bot_messages AS m SET kind='message',recipient_id='channel',text=coalesce(nullif(s.text,''),'Attachment'),messenger_label=s.label
FROM sent s WHERE m.id=s.anchor;

UPDATE bot_messages AS m SET messenger_label='Canopy · from ' || upper(substr(a.provider,1,1)) || substr(a.provider,2) || ' · ' ||
  CASE WHEN c.direct THEN 'DM ' ELSE 'channel ' END || c.channel_id || CASE WHEN c.thread_id<>'' THEN ' · thread ' || c.thread_id ELSE '' END
FROM bot_turns n JOIN bot_turns t ON n.bot_id=t.bot_id AND n.client_request_id='messenger-notify:' || t.id
JOIN bot_channel_conversations c ON c.id=t.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
JOIN messenger_accounts a ON a.id=r.account_id WHERE n.id=m.turn_id AND m.message_key='notify';

UPDATE bot_view_clock SET epoch=canopy_random_uuid();
