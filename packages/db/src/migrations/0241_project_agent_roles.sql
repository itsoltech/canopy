-- A role follows the project across checkouts. Keep its original Markdown intact, including
-- unrecognized plugin settings. The prefix length lets metadata-only reads omit instructions.
CREATE TABLE project_agent_roles (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  slug text COLLATE "C" NOT NULL CHECK (length(slug) <= 64 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$'),
  markdown bytea CHECK (octet_length(markdown) BETWEEN 1 AND 65536),
  frontmatter_bytes integer CHECK (frontmatter_bytes BETWEEN 1 AND octet_length(markdown)),
  provider_binding jsonb CHECK (jsonb_typeof(provider_binding) = 'object'),
  adopted_revision text CHECK (adopted_revision ~ '^[0-9a-f]{64}$'),
  CHECK ((markdown IS NULL) = (frontmatter_bytes IS NULL)),
  PRIMARY KEY (project_id, slug)
);

-- Freeze the eligible sources at upgrade. A later workspace or a change of root must not
-- silently import files from a different checkout. The cursor is committed with each page.
CREATE TABLE project_agent_role_legacy_sources (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES project_workspaces(id) ON DELETE CASCADE,
  worktree_id uuid REFERENCES worktrees(id) ON DELETE CASCADE,
  checkout text NOT NULL CHECK (checkout <> ''),
  completed boolean NOT NULL DEFAULT false,
  cursor text NOT NULL DEFAULT '',
  issues jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(issues) = 'array'),
  CHECK (id = coalesce(worktree_id, workspace_id))
);

CREATE INDEX project_agent_role_legacy_workspace ON project_agent_role_legacy_sources (workspace_id);

INSERT INTO project_agent_role_legacy_sources(id, workspace_id, worktree_id, checkout)
  SELECT w.id, w.id, NULL::uuid, w.root_path
    FROM project_workspaces w JOIN projects p ON p.id = w.project_id
    WHERE p.kind = 'project' AND p.archived_at IS NULL AND NOT p.config_deleted AND w.archived_at IS NULL
      AND w.root_path <> ''
  UNION ALL
  SELECT t.id, w.id, t.id, t.path
    FROM worktrees t JOIN project_workspaces w
      ON (w.id, w.project_id, w.worker_id) = (t.workspace_id, t.project_id, t.worker_id)
    JOIN projects p ON p.id = w.project_id AND p.owner_user_id = t.owner_user_id
    WHERE p.kind = 'project' AND p.archived_at IS NULL AND NOT p.config_deleted
      AND w.archived_at IS NULL AND t.removed_at IS NULL;
