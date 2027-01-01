CREATE TABLE autoresearch_trials (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  run_id TEXT COLLATE NOCASE NOT NULL,
  idx INTEGER NOT NULL CHECK (idx>=0),
  modified INTEGER NOT NULL CHECK (modified BETWEEN 0 AND 9007199254740991),
  marked INTEGER NOT NULL DEFAULT 0 CHECK (marked IN (0,1)),
  parent_idx INTEGER GENERATED ALWAYS AS (json_extract(trial_json,'$.parentIndex')) STORED,
  decision TEXT GENERATED ALWAYS AS (json_extract(trial_json,'$.decision')) STORED,
  duration_ms INTEGER GENERATED ALWAYS AS (json_extract(trial_json,'$.durationMs')) STORED,
  trial_json TEXT NOT NULL CHECK (json_valid(trial_json) AND json_extract(trial_json,'$.index') IS idx),
  PRIMARY KEY (owner_user_id,run_id,idx),
  FOREIGN KEY (owner_user_id,run_id) REFERENCES autoresearch_runs(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE autoresearch_sources (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  run_id TEXT COLLATE NOCASE NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (owner_user_id,run_id,url),
  FOREIGN KEY (owner_user_id,run_id) REFERENCES autoresearch_runs(owner_user_id,id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- Source rounds start at 1. Experiments also have a baseline at 0.
INSERT INTO autoresearch_trials(owner_user_id,run_id,idx,modified,trial_json)
SELECT r.owner_user_id,r.id,json_extract(t.value,'$.index'),r.revision,t.value
FROM autoresearch_runs r CROSS JOIN json_each(r.state_json,'$.run.trials') t;

INSERT INTO autoresearch_sources(owner_user_id,run_id,url)
SELECT t.owner_user_id,t.run_id,s.value
FROM autoresearch_trials t CROSS JOIN json_each(t.trial_json,'$.sources') s
WHERE s.type='text' ON CONFLICT DO NOTHING;

UPDATE autoresearch_runs AS r SET state_json=CASE json_extract(state_json,'$.run.config.mode')
  WHEN 'sources' THEN json_set(state_json,'$.run.trials',json('[]'),'$.run.sourceCount',
    (SELECT count(*) FROM autoresearch_sources s WHERE s.owner_user_id=r.owner_user_id AND s.run_id=r.id))
  WHEN 'measure' THEN json_set(state_json,'$.run.trials',json('[]'),'$.run.evaluatorMs',
    (SELECT coalesce(sum(t.duration_ms),0) FROM autoresearch_trials t WHERE t.owner_user_id=r.owner_user_id AND t.run_id=r.id))
  ELSE json_set(state_json,'$.run.trials',json('[]'))
END WHERE json_type(state_json,'$.run')='object';

CREATE INDEX autoresearch_trials_modified ON autoresearch_trials(owner_user_id,run_id,modified,idx);
CREATE INDEX autoresearch_trials_parent ON autoresearch_trials(owner_user_id,run_id,parent_idx,idx);
CREATE INDEX autoresearch_trials_decision ON autoresearch_trials(owner_user_id,run_id,decision,idx);
CREATE INDEX autoresearch_trials_marked ON autoresearch_trials(owner_user_id,run_id,idx) WHERE marked=1;
CREATE INDEX autoresearch_leaders ON autoresearch_trials(owner_user_id,run_id,idx)
  WHERE decision IN ('improved','qualified');

CREATE INDEX usage_counters_thread_turn ON usage_counters(thread_turn_id) WHERE thread_turn_id IS NOT NULL;
