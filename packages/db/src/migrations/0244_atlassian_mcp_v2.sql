WITH migrated AS (
  UPDATE connector_accounts
  SET url = 'https://mcp.atlassian.com/v2/mcp',
      transport = 'http',
      credentials = NULL,
      legacy_headers = '{}',
      tools = '[]',
      error = NULL,
      status = CASE WHEN status = 'disconnected' THEN 'disconnected' ELSE 'needs_reconnect' END,
      revision = revision + 1,
      updated_at = now()
  WHERE connector_type = 'atlassian'
    AND url IN ('https://mcp.atlassian.com/v1/mcp', 'https://mcp.atlassian.com/v1/mcp/')
  RETURNING id
)
DELETE FROM connector_oauth_states WHERE account_id IN (SELECT id FROM migrated);
