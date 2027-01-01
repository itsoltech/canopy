-- Only a confirmed direct text post can be edited. The original receipt carries
-- the bot and conversation or the connector and thread that published it.
CREATE TABLE messenger_posts (
  account_id TEXT COLLATE NOCASE NOT NULL,
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  bot_call_id TEXT COLLATE NOCASE UNIQUE REFERENCES bot_tool_calls(id) ON DELETE CASCADE,
  connector_execution_id TEXT COLLATE NOCASE UNIQUE REFERENCES connector_executions(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  tasks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tasks) AND json_type(tasks)='array'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  pending_edit TEXT COLLATE NOCASE CHECK (pending_edit IS NULL OR canopy_uuid(pending_edit)),
  CHECK ((bot_call_id IS NULL) <> (connector_execution_id IS NULL)),
  PRIMARY KEY (account_id, channel_id, message_id),
  FOREIGN KEY (account_id,owner_user_id) REFERENCES messenger_accounts(id,owner_user_id) ON DELETE CASCADE
) STRICT;

CREATE TRIGGER clear_messenger_posts
AFTER UPDATE OF deleted_at,provider,external_id,owner_user_id ON messenger_accounts
WHEN NEW.deleted_at IS NOT NULL OR NEW.provider<>OLD.provider
  OR NEW.external_id<>OLD.external_id OR NEW.owner_user_id<>OLD.owner_user_id
BEGIN
  DELETE FROM messenger_posts WHERE account_id=OLD.id;
END;

-- Previous Messages receipts include the text and provider ID. Old Slack
-- confirmations have a permalink with 10 seconds digits and 6 fractional digits.
WITH sent AS (
  SELECT a.id AS account,b.owner_user_id AS owner,a.provider,x.id AS call,
    x.arguments->>'channel' AS channel,x.arguments->>'message' AS body,
    x.result->>'channel_id' AS confirmed_channel,x.result->>'message_id' AS message,
    x.result->>'confirmation' AS confirmation,x.result->>'url' AS url
  FROM bot_tool_calls x JOIN bot_turns t ON t.id=x.turn_id JOIN bots b ON b.id=t.bot_id
  JOIN messenger_accounts a ON a.id=lower(x.arguments->>'account_id') AND a.owner_user_id=b.owner_user_id
  WHERE a.deleted_at IS NULL AND x.status='completed' AND x.tool->>'source'='platform'
    AND x.tool->>'name'='post_' || a.provider || '_message' AND NOT coalesce(x.tool->>'sourceSlackReply',0)
    AND json_type(x.result,'$.error') IS NULL AND json_type(x.result,'$.confirmation')='text'
    AND json_type(x.arguments,'$.channel')='text' AND json_type(x.arguments,'$.message')='text'
    AND coalesce(json_array_length(x.arguments,'$.attachment_ids'),0)=0
), candidates AS (
  SELECT account,owner,channel,call,body,
    CASE WHEN provider='slack' THEN substr(url,-16,10)||'.'||substr(url,-6) ELSE message END AS message_id
  FROM sent
  WHERE (provider='slack' AND confirmation='Posted in Slack as Canopy. '||url
    AND url='https://app.slack.com/archives/'||channel||'/p'||substr(url,-16)
    AND substr(url,-16) REGEXP '^[0-9]{16}$')
    OR (provider IN ('telegram','discord') AND confirmed_channel=channel AND typeof(message)='text' AND message<>'')
)
INSERT INTO messenger_posts(account_id,owner_user_id,channel_id,message_id,bot_call_id,body)
SELECT account,owner,channel,message_id,call,body FROM candidates
GROUP BY account,channel,message_id HAVING count(*)=1;
