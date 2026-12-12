import { clone, create, equals } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { checkOutcome } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { evidenceChanged } from "./acceptance-sources.ts";

const State = github.AcceptanceState;
const MAX_CRITERIA = 32;

interface Evidence {
  incomplete: boolean;
  superseded: boolean;
  checks: ReadonlyMap<string, github.PullRequestCheck>;
  artifacts: ReadonlyMap<github.AcceptanceArtifact, github.AcceptanceArtifact>;
}

function checkState(state: string) {
  if (state === "success") return State.CONFIRMED;

  if (state === "stale") return State.OUTDATED;

  if (checkOutcome(state) === "failed" || state === "failed") return State.FAILED;

  if (["pending", "expected", "queued", "in_progress", "waiting", "requested"].includes(state))
    return State.IN_PROGRESS;

  // Skipped, neutral, unknown and completed without a conclusion prove nothing.
  return State.MISSING;
}

function reconcile(item: github.AcceptanceCriterion, head: string, sources: Evidence) {
  const { evidence } = item;

  if (!evidence.case) return item;
  const next = clone(github.AcceptanceCriterionSchema, item);
  next.state = State.OUTDATED;

  // Returning to a previously observed SHA does not renew an old attestation.
  if (sources.superseded || item.headSha !== head || item.state === State.OUTDATED) return next;

  if (evidence.case === "artifact") {
    if (sources.artifacts.has(evidence.value)) next.state = State.CONFIRMED;

    return next;
  }

  const check = sources.checks.get(evidence.value.nodeId);

  // A partial response cannot confirm a check or prove it was replaced.
  if (!check && sources.incomplete) next.state = State.MISSING;

  if (check && check.runId === evidence.value.runId && check.provider === evidence.value.provider) {
    next.evidence = { case: "check", value: check };
    next.state = checkState(check.state);
  }

  return next;
}

function criterion(edit: github.AcceptanceEdit, headSha: string, sources: Evidence) {
  const requirement = edit.requirement.trim();

  if (!requirement || requirement.length > 300 || /\p{Cc}/u.test(requirement))
    throw new ConnectError("Enter a single line of up to 300 characters.", Code.InvalidArgument);

  const item = create(github.AcceptanceCriterionSchema, {
    id: edit.id || Bun.randomUUIDv7(),
    requirement,
    state: State.MISSING,
  });

  if (!edit.evidence.case) return item;

  item.headSha = headSha;
  item.linkedAt = timestampNow();

  if (edit.evidence.case === "checkNodeId") {
    const check = sources.checks.get(edit.evidence.value);

    if (!check) throw evidenceChanged();
    item.evidence = { case: "check", value: check };
    item.state = checkState(check.state);
  } else {
    const artifact = sources.artifacts.get(edit.evidence.value);

    if (!artifact) throw evidenceChanged();
    item.evidence = { case: "artifact", value: artifact };
    item.state = State.CONFIRMED;
  }

  return item;
}

function applyChange(
  current: github.AcceptanceRevision,
  change: github.SyncPullRequestAcceptanceRequest["change"],
  sources: Evidence,
) {
  const { criteria, headSha } = current;
  current.decision = { case: undefined };

  switch (change.case) {
    case "save": {
      const item = criterion(change.value, headSha, sources);

      if (change.value.id) {
        const index = criteria.findIndex((c) => c.id === item.id);

        if (index < 0) throw evidenceChanged();
        criteria[index] = item;
      } else {
        if (criteria.length >= MAX_CRITERIA)
          throw new ConnectError("This list has 32 criteria. Remove one before adding another.", Code.InvalidArgument);
        criteria.push(item);
      }

      break;
    }

    case "removeId": {
      const index = criteria.findIndex((c) => c.id === change.value);

      if (index < 0) throw evidenceChanged();
      criteria.splice(index, 1);
      break;
    }

    case "accept":
      if (!change.value || !criteria.length || criteria.some((c) => c.state !== State.CONFIRMED))
        throw new ConnectError("Confirm every criterion before accepting this work.", Code.FailedPrecondition);
      current.decision = { case: "accepted", value: true };
      break;

    case "returnForChanges": {
      const ids = change.value.criterionIds;
      const gaps = new Set(criteria.filter((c) => c.state !== State.CONFIRMED).map((c) => c.id));

      if (!ids.length || new Set(ids).size !== ids.length || !ids.every((id) => gaps.has(id)))
        throw new ConnectError("Choose unconfirmed criteria to return for changes.", Code.InvalidArgument);

      current.decision = { case: "returned", value: create(github.AcceptanceReturnSchema, { criterionIds: ids }) };
    }
  }
}

export function nextAcceptance(
  previous: github.AcceptanceRevision,
  request: github.SyncPullRequestAcceptanceRequest,
  sources: Evidence,
) {
  const { change, headSha, expectedRevision } = request;
  const current = clone(github.AcceptanceRevisionSchema, previous);
  current.headSha = headSha;
  current.criteria = previous.criteria.map((item) => reconcile(item, headSha, sources));

  if (sources.superseded) current.decision = { case: undefined };

  const changed = !equals(github.AcceptanceRevisionSchema, current, previous);

  if (changed) current.decision = { case: undefined };

  if (change.case) {
    if (expectedRevision !== previous.revision || changed) throw evidenceChanged();
    applyChange(current, change, sources);
  }

  return current;
}
