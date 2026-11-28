-- NULL is the original generation. A confirmed switch or rewind sets its own operation generation.
ALTER TABLE threads ADD COLUMN provider_binding_id uuid;

-- The binding that admitted the turn, independent of later changes to the thread or queue.
ALTER TABLE turns ADD COLUMN provider_switch jsonb CHECK (jsonb_typeof(provider_switch)='object'),
  ADD COLUMN provider text, ADD COLUMN provider_profile_id text;

-- Before this migration a thread's provider was immutable. Worker transfers could select a different
-- profile. A transfer freezes its family, so the first later committed transfer records the earlier profile.
WITH transfers AS MATERIALIZED (
  SELECT member AS thread_id,x.created_at,s->>'sourceProfileId' AS profile
    FROM thread_transfers x CROSS JOIN LATERAL unnest(x.family) member
    LEFT JOIN LATERAL jsonb_array_elements(x.sessions) s ON s->>'threadId'=member::text
    WHERE x.state IN ('committed','done')
), bindings AS (
  SELECT u.id,t.provider,CASE WHEN x.thread_id IS NULL THEN coalesce(nullif(t.provider_profile_id,''),'native')
    WHEN x.profile IS NOT NULL THEN coalesce(nullif(x.profile,''),'native') END AS profile
  FROM turns u JOIN threads t ON t.id=u.thread_id
  LEFT JOIN LATERAL (SELECT created_at FROM worker_commands WHERE turn_id=u.id AND kind='startTurn'
    ORDER BY created_at DESC LIMIT 1) cmd ON true
  LEFT JOIN LATERAL (SELECT * FROM transfers x WHERE x.thread_id=t.id
    AND x.created_at>coalesce(cmd.created_at,u.started_at,u.queued_at) ORDER BY x.created_at LIMIT 1) x ON true
  WHERE cmd.created_at IS NOT NULL OR u.started_at IS NOT NULL OR u.provider_turn_ref IS NOT NULL
    OR u.first_seq IS NOT NULL OR u.status='completed'
)
UPDATE turns u SET provider=b.provider,provider_profile_id=b.profile FROM bindings b WHERE u.id=b.id;

CREATE TABLE thread_provider_switches (
  id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  command_id uuid NOT NULL UNIQUE,
  source_provider text NOT NULL,
  source_profile_id text,
  source_session_id text NOT NULL,
  target_provider text NOT NULL,
  target_profile_id text,
  target_session_id text,
  through_seq bigint NOT NULL CHECK (through_seq>=0),
  native boolean NOT NULL DEFAULT false,
  context_after_seq bigint NOT NULL DEFAULT 0 CHECK (context_after_seq BETWEEN 0 AND through_seq),
  context_turn_id uuid,
  context_delivered boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'preparing' CHECK (state IN ('preparing','completed','failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (context_turn_id, thread_id) REFERENCES turns(id,thread_id),
  FOREIGN KEY (id, thread_id) REFERENCES turns(id,thread_id) ON DELETE CASCADE,
  CHECK (state <> 'completed' OR nullif(target_session_id,'') IS NOT NULL)
);
CREATE INDEX thread_transfers_committed_family ON thread_transfers USING gin(family) WHERE state IN ('committed','done');
CREATE INDEX thread_provider_switches_history ON thread_provider_switches(thread_id,through_seq);
CREATE UNIQUE INDEX thread_provider_switches_preparing ON thread_provider_switches(thread_id) WHERE state='preparing';

ALTER TABLE thread_rewinds ADD COLUMN source_binding jsonb, ADD COLUMN replacement_binding jsonb;

ALTER TABLE goals ADD COLUMN provider_resume_switch_id uuid REFERENCES thread_provider_switches(id) ON DELETE SET NULL;
CREATE TABLE goal_provider_usage (
  goal_id uuid NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  provider text NOT NULL,
  profile_id text NOT NULL,
  session_id text NOT NULL,
  native_budget bigint,
  control_id uuid,
  tokens_used bigint NOT NULL DEFAULT 0,
  time_used_seconds integer NOT NULL DEFAULT 0,
  iterations integer NOT NULL DEFAULT 0,
  binding_id text NOT NULL,
  PRIMARY KEY(goal_id,binding_id)
);

-- A queued message can change position or follow a switch. Record its actual executor only on admission.
CREATE FUNCTION stamp_start_turn_provider() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM turns u WHERE u.id=NEW.turn_id AND u.provider_switch IS NOT NULL)
     AND (NEW.turn_id::text IS DISTINCT FROM current_setting('canopy.provider_switch_start',true)
       OR NOT EXISTS (SELECT FROM thread_provider_switches s JOIN threads t ON t.id=s.thread_id
         WHERE s.id=NEW.turn_id AND t.id=NEW.thread_id AND t.provider_binding_id=s.id AND s.state='completed'
           AND (t.provider,coalesce(nullif(t.provider_profile_id,''),'native'),t.provider_thread_id)
             = (s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.target_session_id))) THEN
    RAISE EXCEPTION 'This turn requires its prepared provider session and context.' USING ERRCODE='check_violation';
  END IF;
  UPDATE turns u SET provider=t.provider,provider_profile_id=coalesce(nullif(t.provider_profile_id,''),'native'),
    provider_session_id=t.provider_thread_id
    FROM threads t WHERE t.id=NEW.thread_id AND u.id=NEW.turn_id AND u.thread_id=t.id;
  RETURN NEW;
END $$;
CREATE TRIGGER worker_commands_turn_provider AFTER INSERT ON worker_commands
  FOR EACH ROW WHEN (NEW.kind='startTurn' AND NEW.status='pending') EXECUTE FUNCTION stamp_start_turn_provider();

CREATE OR REPLACE FUNCTION turns_rewind_admission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pending uuid; preparing boolean;
BEGIN
  SELECT rewind_pending_id, preparation_fingerprint IS NOT NULL INTO pending, preparing
    FROM threads WHERE id=NEW.thread_id FOR UPDATE;
  IF preparing THEN
    RAISE EXCEPTION 'This thread is still preparing its worktree.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'thread_worktree_preparing';
  END IF;
  IF pending IS NOT NULL AND (TG_OP='INSERT' OR NEW.status='running') THEN
    RAISE EXCEPTION 'This thread is rewinding. Wait for it to finish.' USING ERRCODE='check_violation';
  END IF;
  IF TG_OP='INSERT' OR (NEW.started_at IS NOT NULL AND OLD.started_at IS NULL)
     OR (OLD.provider_turn_ref IS NULL AND NEW.provider_turn_ref IS NOT NULL AND NEW.status='running') THEN
    -- The first native reference can follow a credential rotation. A late event from a historical
    -- executor must never attach to the current provider or profile.
    SELECT t.provider_thread_id INTO NEW.provider_session_id FROM threads t WHERE t.id=NEW.thread_id
      AND (NEW.provider IS NULL OR (NEW.provider,NEW.provider_profile_id)
        = (t.provider,coalesce(nullif(t.provider_profile_id,''),'native')));
    IF NOT FOUND THEN NEW.provider_session_id := OLD.provider_session_id; END IF;
    IF NEW.provider IS NULL AND (NEW.status <> 'queued' OR NEW.started_at IS NOT NULL) THEN
      SELECT provider,coalesce(nullif(provider_profile_id,''),'native') INTO NEW.provider,NEW.provider_profile_id
        FROM threads WHERE id=NEW.thread_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION threads_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transferred boolean := false; switched boolean := false;
BEGIN
  IF OLD.rewind_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to) THEN
    RAISE EXCEPTION 'Wait for the thread to finish rewinding.' USING ERRCODE='check_violation';
  END IF;
  IF OLD.transfer_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to,NEW.rewind_pending_id)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to,OLD.rewind_pending_id) THEN
    RAISE EXCEPTION 'This thread is moving to another worker. Try again in a moment.' USING ERRCODE='check_violation';
  END IF;
  IF OLD.transfer_pending_id IS NOT NULL
     AND OLD.transfer_pending_id::text = current_setting('canopy.thread_transfer', true)
     AND NEW.transfer_pending_id IS NULL
     AND (NEW.project_id, NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
          NEW.runtime, NEW.provider, NEW.fork_source_thread_id, NEW.fork_after_turn_id, NEW.provider_thread_id)
         IS NOT DISTINCT FROM
         (OLD.project_id, OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
          OLD.runtime, OLD.provider, OLD.fork_source_thread_id, OLD.fork_after_turn_id, OLD.provider_thread_id)
     AND EXISTS (
       SELECT 1 FROM thread_transfers x
       WHERE x.id=OLD.transfer_pending_id AND x.owner_user_id=OLD.owner_user_id AND x.state='prepared'
         AND OLD.id = ANY(x.family) AND x.source_worker_id=OLD.worker_id
         AND x.target_worker_id=NEW.worker_id AND x.target_workspace_id=NEW.workspace_id
         AND x.target_cwd=NEW.cwd AND x.target_worktree_id IS NOT DISTINCT FROM NEW.worktree_id
         AND ((x.sessions='[]'::jsonb AND OLD.provider_thread_id IS NULL AND OLD.provider_binding_id IS NULL
           AND NEW.provider_binding_id IS NULL AND NEW.provider_profile_id IS NOT DISTINCT FROM OLD.provider_profile_id)
          OR EXISTS(SELECT FROM jsonb_array_elements(x.sessions) p WHERE p->>'threadId'=OLD.id::text
           AND p->>'provider'=OLD.provider AND p->>'providerThreadId'=OLD.provider_thread_id
           AND coalesce(nullif(p->>'sourceProfileId',''),'native')=coalesce(nullif(OLD.provider_profile_id,''),'native')
           AND coalesce(nullif(p->>'targetProfileId',''),'native')=coalesce(nullif(NEW.provider_profile_id,''),'native')
           AND coalesce(p->>'sourceBindingId','')=coalesce(OLD.provider_binding_id::text,'')
           AND (OLD.provider_binding_id IS NULL OR p->>'bindOnTarget'='true')
           AND NEW.provider_binding_id IS NOT DISTINCT FROM
             (CASE WHEN p->>'bindOnTarget'='true' THEN x.id ELSE OLD.provider_binding_id END)))) THEN
    transferred := true;
  END IF;
  IF (NEW.provider, NEW.provider_profile_id, NEW.provider_binding_id) IS DISTINCT FROM (OLD.provider, OLD.provider_profile_id, OLD.provider_binding_id)
     AND NOT transferred THEN
    SELECT EXISTS (
      SELECT 1 FROM thread_provider_switches s JOIN turns u ON u.id=s.id
      WHERE s.id::text=current_setting('canopy.thread_provider_switch',true)
        AND s.thread_id=OLD.id AND s.state='completed' AND NEW.provider_binding_id=s.id
        AND u.provider_switch->>'sourceBindingId'=coalesce(OLD.provider_binding_id::text,'') AND u.status='queued' AND u.rewind_id IS NULL
        AND (u.provider_switch->>'provider', u.provider_switch->>'profileId', u.provider_switch->>'sourceProvider',
             u.provider_switch->>'sourceProfileId',u.provider_switch->>'sourceSessionId')
          = (s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.source_provider,
             coalesce(nullif(s.source_profile_id,''),'native'),s.source_session_id)
        AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.id=s.command_id AND c.turn_id=u.id
          AND c.thread_id=OLD.id AND c.worker_id=OLD.worker_id AND c.kind='prepareThreadProvider'
          AND c.status='completed' AND c.result->>'ok'='true'
          AND c.result#>>'{preparedThreadProvider,providerThreadId}'=s.target_session_id
          AND coalesce(c.result#>>'{preparedThreadProvider,resumed}','false')=s.native::text)
        AND (s.source_provider, coalesce(nullif(s.source_profile_id,''),'native'), s.source_session_id)
          IS NOT DISTINCT FROM (OLD.provider,coalesce(nullif(OLD.provider_profile_id,''),'native'),OLD.provider_thread_id)
        AND (s.target_provider, coalesce(nullif(s.target_profile_id,''),'native'), s.target_session_id)
          IS NOT DISTINCT FROM (NEW.provider,coalesce(nullif(NEW.provider_profile_id,''),'native'),NEW.provider_thread_id)
        AND OLD.runtime='worker' AND OLD.transfer_pending_id IS NULL AND OLD.rewind_pending_id IS NULL
        AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL
        AND (NEW.archived_at, NEW.deleted_at, NEW.moved_to, NEW.rewind_pending_id, NEW.transfer_pending_id,
             NEW.cwd, NEW.worktree_id, NEW.preparation_fingerprint, NEW.settings->'sandboxProfile')
          IS NOT DISTINCT FROM (OLD.archived_at, OLD.deleted_at, OLD.moved_to, OLD.rewind_pending_id, OLD.transfer_pending_id,
             OLD.cwd, OLD.worktree_id, OLD.preparation_fingerprint, OLD.settings->'sandboxProfile')
    ) INTO switched;
    IF NOT switched AND OLD.rewind_pending_id IS NOT NULL
       AND OLD.rewind_pending_id::text=current_setting('canopy.thread_rewind_binding',true)
       AND NEW.rewind_pending_id IS NULL AND OLD.transfer_pending_id IS NULL
       AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to,NEW.cwd,NEW.worktree_id,NEW.settings->'sandboxProfile')
          IS NOT DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to,OLD.cwd,OLD.worktree_id,OLD.settings->'sandboxProfile') THEN
      SELECT EXISTS (SELECT FROM thread_rewinds r JOIN worker_commands c ON c.id=r.command_id
        CROSS JOIN LATERAL (SELECT
          CASE r.status WHEN 'completed' THEN r.source_binding ELSE r.replacement_binding END AS before,
          CASE r.status WHEN 'completed' THEN r.replacement_binding ELSE r.source_binding END AS after) b
        WHERE r.id=OLD.rewind_pending_id AND r.thread_id=OLD.id AND r.owner_user_id=OLD.owner_user_id
          AND c.thread_id=OLD.id AND c.worker_id=OLD.worker_id AND c.kind='rewindThread' AND c.status='completed'
          AND c.result->>'ok'='true' AND c.result#>>'{rewind,providerBindingId}'=r.command_id::text
          AND c.result#>>'{rewind,providerThreadId}'=NEW.provider_thread_id AND NEW.provider_binding_id=r.command_id
          AND coalesce(OLD.provider_binding_id::text,'')=b.before->>'generation'
          AND r.status IN ('completed','restored')
          AND (b.before->>'provider',b.before->>'profileId')=(OLD.provider,coalesce(nullif(OLD.provider_profile_id,''),'native'))
          AND (b.after->>'provider',b.after->>'profileId')=(NEW.provider,coalesce(nullif(NEW.provider_profile_id,''),'native'))
          AND (OLD.provider_thread_id,NEW.provider_thread_id) =
            (CASE r.status WHEN 'completed' THEN r.source_provider_thread_id ELSE r.replacement_provider_thread_id END,
             CASE r.status WHEN 'completed' THEN r.replacement_provider_thread_id ELSE r.source_provider_thread_id END)
      ) INTO switched;
    END IF;
    IF NOT switched THEN
      RAISE EXCEPTION 'thread placement and lineage are immutable outside an approved provider switch'
        USING ERRCODE='check_violation';
    END IF;
  END IF;
  IF ((OLD.moved_to IS NULL AND NEW.moved_to IS NOT NULL)
      OR (OLD.transfer_pending_id IS NULL AND NEW.transfer_pending_id IS NOT NULL))
     AND EXISTS (WITH RECURSIVE generation(id) AS (
       SELECT OLD.provider_binding_id UNION SELECT nullif(r.source_binding->>'generation','')::uuid
         FROM generation g JOIN thread_rewinds r ON r.thread_id=OLD.id AND r.command_id=g.id AND r.status='restored')
       SELECT FROM thread_provider_switches s JOIN turns switching ON switching.id=s.id
         LEFT JOIN turns receipt ON receipt.id=s.context_turn_id WHERE s.thread_id=OLD.id
         AND (s.state='preparing' OR (s.state='completed' AND s.id IN (SELECT id FROM generation)
           AND switching.rewind_id IS NULL AND (NOT s.context_delivered OR receipt.rewind_id IS NOT NULL)))) THEN
    RAISE EXCEPTION 'Finish the provider switch and its history handoff before moving this thread.' USING ERRCODE='check_violation';
  END IF;
  -- What the move checked stays as it was until it ends: the instance and the sandbox profile.
  IF OLD.transfer_pending_id IS NOT NULL AND NOT transferred
     AND (NEW.provider_profile_id, NEW.settings->'sandboxProfile')
         IS DISTINCT FROM (OLD.provider_profile_id, OLD.settings->'sandboxProfile') THEN
    RAISE EXCEPTION 'This thread is moving to another worker. Try again in a moment.' USING ERRCODE='check_violation';
  END IF;
  IF NOT transferred AND ((NEW.project_id, NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
      NEW.runtime, NEW.worker_id, NEW.workspace_id, NEW.fork_source_thread_id, NEW.fork_after_turn_id)
     IS DISTINCT FROM
     (OLD.project_id, OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
      OLD.runtime, OLD.worker_id, OLD.workspace_id, OLD.fork_source_thread_id, OLD.fork_after_turn_id)
     OR (OLD.preparation_fingerprint IS NOT NULL AND NEW.creation_request_id IS DISTINCT FROM OLD.creation_request_id)) THEN
    RAISE EXCEPTION 'thread placement and lineage are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT transferred AND (NEW.cwd, NEW.worktree_id, NEW.preparation_fingerprint)
     IS DISTINCT FROM (OLD.cwd, OLD.worktree_id, OLD.preparation_fingerprint)
     AND NOT (
       OLD.preparation_fingerprint IS NOT NULL AND NEW.preparation_fingerprint IS NULL
       AND OLD.status = 'creating' AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL
       AND OLD.provider_thread_id IS NULL AND OLD.rewind_pending_id IS NULL
       AND NEW.cwd IS NOT NULL AND NEW.worktree_id IS NOT NULL
       AND NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND NEW.moved_to IS NULL
       AND NEW.provider_thread_id IS NULL AND NEW.rewind_pending_id IS NULL
     )
     AND NOT (
       OLD.preparation_fingerprint IS NULL AND NEW.preparation_fingerprint IS NULL
       AND OLD.runtime='worker' AND OLD.cwd IS NOT NULL AND NEW.cwd IS NOT NULL
       AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL AND OLD.rewind_pending_id IS NULL
       AND NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND NEW.moved_to IS NULL AND NEW.rewind_pending_id IS NULL
       AND nullif(OLD.settings->'sandboxProfile','null'::jsonb) IS NULL
       AND ((NEW.worktree_id IS NOT NULL AND NEW.worktree_id IS DISTINCT FROM OLD.worktree_id) OR
            (NEW.worktree_id IS NULL AND NEW.cwd = (SELECT root_path FROM project_workspaces WHERE id=NEW.workspace_id)))
       AND EXISTS (SELECT 1 FROM turns WHERE id=nullif(current_setting('canopy.switch_worktree_turn',true),'')::uuid
                     AND thread_id=OLD.id AND status='running' AND rewind_id IS NULL)
     ) THEN
    RAISE EXCEPTION 'thread worktree placement is immutable outside finalization or an active turn switch' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT switched AND OLD.provider_thread_id IS NOT NULL AND NEW.provider_thread_id IS DISTINCT FROM OLD.provider_thread_id
     AND (NEW.provider_thread_id IS NULL OR EXISTS (
       SELECT 1 FROM turns WHERE thread_id=NEW.id AND started_at IS NOT NULL
         AND rewind_id IS NULL AND provider_session_id=OLD.provider_thread_id))
     AND NOT EXISTS (
       SELECT 1 FROM thread_rewinds r WHERE r.id=OLD.rewind_pending_id AND r.thread_id=OLD.id
         AND r.owner_user_id=OLD.owner_user_id
         AND ((r.status='completed' AND OLD.provider_thread_id=r.source_provider_thread_id
                AND NEW.provider_thread_id=r.replacement_provider_thread_id)
           OR (r.status='restored' AND OLD.provider_thread_id=r.replacement_provider_thread_id
                AND NEW.provider_thread_id=r.source_provider_thread_id)))
     AND NOT (
       OLD.provider='codex' AND nullif(NEW.provider_thread_id,'') IS NOT NULL
       AND OLD.rewind_pending_id IS NULL AND OLD.transfer_pending_id IS NULL
       AND EXISTS (
         SELECT 1 FROM project_secret_leases l JOIN turns u ON u.thread_id=l.thread_id AND u.id=l.turn_id
         WHERE l.thread_id=OLD.id AND l.owner_user_id=OLD.owner_user_id AND l.project_id=OLD.project_id
           AND l.worker_id=OLD.worker_id AND u.provider_session_id=OLD.provider_thread_id
           AND coalesce(l.value_released, l.last_delivery_at IS NOT NULL)
           AND u.rewind_id IS NULL AND u.status IN ('completed','interrupted','failed','cancelled'))
       AND NOT EXISTS (
         SELECT 1 FROM turns u WHERE u.thread_id=OLD.id AND u.started_at IS NOT NULL
           AND (u.provider_session_id=NEW.provider_thread_id
             OR (u.rewind_id IS NULL AND u.status='running' AND u.provider_turn_ref IS NOT NULL)))
       AND EXISTS (
         SELECT 1 FROM thread_events e WHERE e.thread_id=OLD.id AND e.seq>OLD.last_seq
           AND e.origin='worker' AND e.kind='thread_ready'
           AND e.payload #>> '{threadReady,replacesProviderThreadId}'=OLD.provider_thread_id
           AND e.payload #>> '{threadReady,providerThreadId}'=NEW.provider_thread_id)
     ) THEN
    RAISE EXCEPTION 'provider session replacement requires a completed rewind' USING ERRCODE = 'check_violation';
  END IF;
  -- A first native start can replace an empty session. Keep its admitted binding on the replacement.
  IF NOT switched AND OLD.provider_thread_id IS NOT NULL AND NEW.provider_thread_id IS DISTINCT FROM OLD.provider_thread_id
     AND OLD.rewind_pending_id IS NULL THEN
    UPDATE turns SET provider_session_id=NEW.provider_thread_id WHERE thread_id=OLD.id AND status='queued'
      AND provider=OLD.provider AND provider_profile_id=coalesce(nullif(OLD.provider_profile_id,''),'native')
      AND provider_session_id=OLD.provider_thread_id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- A native turn reference survives a worker transfer only if that exact session was installed.
-- The target's profile can differ from the profile that executed the original turn.
CREATE FUNCTION thread_turn_local_profile(u turns, worker uuid) RETURNS text LANGUAGE sql STABLE AS $$
  WITH moved AS (
    SELECT x.target_worker_id,x.sessions FROM thread_transfers x
    WHERE x.family @> ARRAY[u.thread_id] AND x.state IN ('committed','done')
      AND x.created_at>coalesce(u.started_at,u.queued_at)
    ORDER BY x.created_at DESC LIMIT 1
  )
  SELECT CASE WHEN EXISTS (SELECT FROM moved) THEN (
    SELECT coalesce(nullif(s->>'targetProfileId',''),'native') FROM moved m,
      LATERAL jsonb_array_elements(m.sessions) s WHERE m.target_worker_id=worker
      AND s->>'threadId'=u.thread_id::text AND s->>'provider'=u.provider
      AND s->>'providerThreadId'=u.provider_session_id AND s ? 'targetProfileId' LIMIT 1
  ) WHEN EXISTS(SELECT FROM threads t WHERE t.id=u.thread_id AND t.worker_id=worker) THEN u.provider_profile_id END
$$;

CREATE OR REPLACE FUNCTION threads_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent threads%ROWTYPE;
  source threads%ROWTYPE;
  source_turn turns%ROWTYPE;
BEGIN
  IF NEW.kind = 'side' THEN
    SELECT * INTO parent FROM threads WHERE id = NEW.parent_thread_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent thread % not found', NEW.parent_thread_id USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF parent.archived_at IS NOT NULL OR parent.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'parent thread % is unavailable', parent.id USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.project_id <> parent.project_id OR NEW.owner_user_id <> parent.owner_user_id
       OR NEW.root_thread_id <> parent.root_thread_id OR NEW.depth <> parent.depth + 1 THEN
      RAISE EXCEPTION 'side thread must share project, owner and tree with its parent' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.runtime <> parent.runtime OR NEW.worker_id IS DISTINCT FROM parent.worker_id
       OR NEW.workspace_id IS DISTINCT FROM parent.workspace_id THEN
      RAISE EXCEPTION 'side thread must run in its parent workspace on the same worker' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.fork_source_thread_id IS NOT NULL THEN
    SELECT * INTO source FROM threads WHERE id = NEW.fork_source_thread_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fork source % not found', NEW.fork_source_thread_id USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.kind = 'side' AND source.root_thread_id <> NEW.root_thread_id THEN
      RAISE EXCEPTION 'fork source must be in the same thread tree' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'main' AND (NEW.project_id <> source.project_id OR NEW.owner_user_id <> source.owner_user_id
       OR NEW.runtime <> source.runtime OR NEW.worker_id IS DISTINCT FROM source.worker_id) THEN
      RAISE EXCEPTION 'a forked main thread must share project, owner and worker with its source' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.fork_after_turn_id IS NULL THEN
      SELECT * INTO source_turn FROM turns
       WHERE thread_id = source.id AND status = 'completed' ORDER BY ordinal DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'fork source % has no completed turn', source.id USING ERRCODE = 'check_violation';
      END IF;
      NEW.fork_after_turn_id := source_turn.id;
    ELSE
      SELECT * INTO source_turn FROM turns WHERE id = NEW.fork_after_turn_id AND thread_id = source.id;
      IF NOT FOUND OR source_turn.status NOT IN ('completed', 'failed', 'interrupted') THEN
        RAISE EXCEPTION 'fork point must be an ended turn of the source thread' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF coalesce(source_turn.provider,source.provider) <> NEW.provider THEN
      RAISE EXCEPTION 'fork must keep the provider of its source turn' USING ERRCODE='check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM thread_provider_switches WHERE thread_id=source.id AND state='completed')
       AND (source_turn.provider_session_id IS NULL OR
         thread_turn_local_profile(source_turn, NEW.worker_id) IS DISTINCT FROM coalesce(nullif(NEW.provider_profile_id,''),'native')) THEN
      RAISE EXCEPTION 'fork requires the recorded session and profile of its source turn' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Scoped history reads keep a call receipt and recheck visibility on replay.
ALTER TABLE agent_bus_calls DROP CONSTRAINT agent_bus_calls_tool_check;
ALTER TABLE agent_bus_calls ADD CONSTRAINT agent_bus_calls_tool_check CHECK (tool IN (
  'list_agents', 'spawn_thread', 'start_thread', 'send_message', 'wait_threads', 'get_thread', 'read_thread', 'read_provider_history', 'list_threads',
  'interrupt_thread', 'close_thread', 'list_interactions', 'answer_interaction',
  'schedule_wakeup', 'schedule_recurring', 'list_schedules', 'cancel_schedule',
  'list_background_tasks', 'get_background_task', 'stop_background_task',
  'ask_user', 'get_answers', 'request_secret', 'show_images', 'show_video', 'import_image_reply', 'render_visual', 'render_html',
  'watch_pr_checks', 'list_pr_watches', 'cancel_pr_watch', 'link_pull_request', 'message_delegating_bot',
  'find_canopy_settings', 'list_project_secrets', 'switch_worktree', 'update_tasks'
)) NOT VALID;

-- Linked pickers consume configuration versions and the reported availability and sandbox support
-- of the worker's provider profiles. Identical acknowledgements do not advance the metadata clock.
CREATE CONSTRAINT TRIGGER computer_worker_config_membership AFTER INSERT OR DELETE ON worker_configs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION computer_thread_changed('metadata');
CREATE CONSTRAINT TRIGGER computer_worker_config_update AFTER UPDATE ON worker_configs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD.version,OLD.applied_version,OLD.applied_ok,OLD.apply_report->'profiles')
    IS DISTINCT FROM (NEW.version,NEW.applied_version,NEW.applied_ok,NEW.apply_report->'profiles'))
  EXECUTE FUNCTION computer_thread_changed('metadata');

-- Rekeyed provider instances have different home and local picker slugs. Only mappings
-- that can be projected to a consenting peer need an overview refresh.
CREATE CONSTRAINT TRIGGER computer_instance_alias_added AFTER INSERT ON config_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.kind='instance' AND NEW.unsupported='' AND split_part(NEW.global_id,':',2)<>NEW.local_id)
  EXECUTE FUNCTION computer_thread_changed('metadata');
CREATE CONSTRAINT TRIGGER computer_instance_alias_removed AFTER DELETE ON config_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.kind='instance' AND OLD.unsupported='' AND split_part(OLD.global_id,':',2)<>OLD.local_id)
  EXECUTE FUNCTION computer_thread_changed('metadata');
CREATE CONSTRAINT TRIGGER computer_instance_alias_updated AFTER UPDATE ON config_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (((OLD.kind='instance' AND OLD.unsupported='' AND split_part(OLD.global_id,':',2)<>OLD.local_id)
    OR (NEW.kind='instance' AND NEW.unsupported='' AND split_part(NEW.global_id,':',2)<>NEW.local_id))
    AND (OLD.kind,OLD.global_id,OLD.local_id,OLD.unsupported)
      IS DISTINCT FROM (NEW.kind,NEW.global_id,NEW.local_id,NEW.unsupported))
  EXECUTE FUNCTION computer_thread_changed('metadata');
CREATE CONSTRAINT TRIGGER computer_peer_picker_consent AFTER UPDATE ON computer_peers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD.via_node_id IS NULL OR NEW.via_node_id IS NULL) AND
    (OLD.share_config,OLD.peer_share_config) IS DISTINCT FROM (NEW.share_config,NEW.peer_share_config))
  EXECUTE FUNCTION computer_thread_changed('metadata');
