CREATE TABLE external_mcp_settings (
  owner_user_id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  origin TEXT NOT NULL CHECK (enabled=0 OR origin<>''),
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535)
) STRICT;

CREATE TABLE external_mcp_clients (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_name TEXT CHECK (length(client_name)<=120),
  redirect_uris TEXT NOT NULL CHECK (json_type(redirect_uris)='array' AND json_array_length(redirect_uris) BETWEEN 1 AND 5),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  has_granted INTEGER NOT NULL DEFAULT 0 CHECK (has_granted IN (0,1)),
  PRIMARY KEY (owner_user_id,issuer,client_id)
) STRICT;

CREATE TABLE external_mcp_authorizations (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  issuer TEXT NOT NULL,
  authorization_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL CHECK (length(redirect_uri) BETWEEN 1 AND 2048),
  state TEXT CHECK (length(state)<=1024),
  code_challenge TEXT NOT NULL CHECK (length(code_challenge)=43),
  browser_binding TEXT NOT NULL CHECK (length(browser_binding)=43),
  scope TEXT NOT NULL CHECK (scope='canopy:control'),
  resource TEXT NOT NULL CHECK (resource=issuer||'/mcp'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','code')),
  code_digest TEXT CHECK (length(code_digest)=64 AND code_digest NOT GLOB '*[^0-9a-f]*'),
  expires_at INTEGER NOT NULL,
  CHECK ((status='code')=(code_digest IS NOT NULL)),
  PRIMARY KEY (owner_user_id,issuer,authorization_id),
  FOREIGN KEY (owner_user_id,issuer,client_id) REFERENCES external_mcp_clients(owner_user_id,issuer,client_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX external_mcp_authorization_code ON external_mcp_authorizations(owner_user_id,issuer,code_digest)
  WHERE code_digest IS NOT NULL;
CREATE INDEX external_mcp_authorization_client ON external_mcp_authorizations(owner_user_id,issuer,client_id,expires_at);

CREATE TABLE external_mcp_grants (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  issuer TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL CHECK (length(redirect_uri) BETWEEN 1 AND 2048),
  scope TEXT NOT NULL CHECK (scope='canopy:control'),
  resource TEXT NOT NULL CHECK (resource=issuer||'/mcp'),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (owner_user_id,issuer,grant_id),
  FOREIGN KEY (owner_user_id,issuer,client_id) REFERENCES external_mcp_clients(owner_user_id,issuer,client_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX external_mcp_grant_client ON external_mcp_grants(owner_user_id,issuer,client_id,expires_at);

CREATE TABLE external_mcp_tokens (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  issuer TEXT NOT NULL,
  digest TEXT NOT NULL CHECK (length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
  grant_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  expires_at INTEGER NOT NULL,
  used_at INTEGER CHECK (kind='refresh' OR used_at IS NULL),
  PRIMARY KEY (owner_user_id,issuer,digest),
  FOREIGN KEY (owner_user_id,issuer,grant_id) REFERENCES external_mcp_grants(owner_user_id,issuer,grant_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX external_mcp_current_refresh ON external_mcp_tokens(owner_user_id,issuer,grant_id)
  WHERE kind='refresh' AND used_at IS NULL;
CREATE INDEX external_mcp_token_grant ON external_mcp_tokens(owner_user_id,issuer,grant_id);
CREATE INDEX external_mcp_token_expiry ON external_mcp_tokens(owner_user_id,issuer,expires_at);
