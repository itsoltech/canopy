ALTER TABLE turns DROP CONSTRAINT turns_trigger_check;
ALTER TABLE turns ADD CONSTRAINT turns_trigger_check CHECK (
  trigger IN ('user','agent_bus','schedule','interaction','goal','provider','recovery','background_task','bot','linked_agent','import','pr_checks','advisor_review')
);
ALTER TABLE turns DROP CONSTRAINT turns_hops_by_trigger;
ALTER TABLE turns ADD CONSTRAINT turns_hops_by_trigger CHECK (
  (trigger IN ('user','goal','provider','recovery','import') AND hops = 0)
  OR (trigger IN ('agent_bus','background_task','bot','linked_agent','pr_checks','advisor_review') AND hops > 0)
  OR trigger IN ('schedule','interaction')
);
