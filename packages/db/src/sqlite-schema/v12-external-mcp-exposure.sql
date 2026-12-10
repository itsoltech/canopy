ALTER TABLE external_mcp_settings RENAME TO external_mcp_settings_v11;

CREATE TABLE external_mcp_settings (
  owner_user_id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  origin TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  exposure TEXT NOT NULL DEFAULT 'proxy' CHECK (exposure IN ('proxy','tailscale')),
  listen_host TEXT NOT NULL DEFAULT '',
  port_automatic INTEGER NOT NULL DEFAULT 0 CHECK (port_automatic IN (0,1)),
  proxy_origin TEXT NOT NULL DEFAULT '',
  tailscale_port INTEGER NOT NULL DEFAULT 0 CHECK (tailscale_port BETWEEN 0 AND 65535),
  tailscale_origin TEXT NOT NULL DEFAULT '',
  serve_port INTEGER CHECK (serve_port BETWEEN 1 AND 65535),
  serve_host TEXT CHECK (serve_host<>''),
  serve_target TEXT CHECK (serve_target<>''),
  CHECK (enabled=0 OR origin<>'' OR exposure='tailscale'),
  CHECK ((serve_target IS NULL AND serve_host IS NULL AND serve_port IS NULL)
    OR (serve_target IS NOT NULL AND serve_host IS NOT NULL AND serve_port IS NOT NULL))
) STRICT;

INSERT INTO external_mcp_settings(owner_user_id,enabled,origin,port,proxy_origin)
  SELECT owner_user_id,enabled,origin,port,origin FROM external_mcp_settings_v11;

DROP TABLE external_mcp_settings_v11;
