import { expect, test } from "bun:test";
import {
  DAY,
  DEV_NEXT_SOAK_MS,
  HOUR,
  selectPromotion,
  type PromotionCommit,
  type PromotionInput,
} from "./promotion-policy.ts";
import { promotionLinks } from "./promotion-links.ts";

const now = 20_000 * DAY;
const target = "0".repeat(40);

function commit(id: number, ageHours: number, message = "feat: feature"): PromotionCommit {
  return {
    sha: id.toString(16).padStart(40, "a"),
    landedAt: now - ageHours * HOUR,
    message,
    prs: [{ number: id, body: "", hold: false }],
    green: true,
    release: { tag: `v0.2.0-nightly.${id}`, readyAt: now - ageHours * HOUR },
  };
}

function input(commits: PromotionCommit[]): PromotionInput {
  return { path: "dev-next", target, commits, now, soakMs: DEV_NEXT_SOAK_MS, paused: false, blockers: [] };
}

function stableInput(commits: PromotionCommit[], beta: PromotionCommit): PromotionInput {
  return {
    ...input(commits),
    path: "next-main",
    soakMs: DAY,
    activeBeta: { tag: beta.release!.tag, sha: beta.sha },
  };
}

test("soak picks an ancestor; feature and its one-hour-later fix wait until both have soaked", () => {
  const feature = commit(68, 6.5);
  const fix = commit(69, 5.5, "fix: repair feature\n\nBlocks-Promotion: #68");
  const data = input([feature, fix]);
  const held = selectPromotion(data);
  expect(held.initial).toBe(feature.sha);
  expect(held.sha).toBe(target);
  expect(held.holds[0]?.reason).toContain(fix.sha);
  expect(selectPromotion({ ...data, now: now + 0.5 * HOUR }).sha).toBe(fix.sha);
  expect(selectPromotion(input([commit(1, 48), commit(2, 3, "feat: newer")])).sha).toBe(commit(1, 48).sha);
});

test("a hold trailer targets the specified PR or SHA, regardless of other references", () => {
  const unrelated = commit(1, 50);
  const original = commit(2, 8);

  for (const target of ["#2", original.sha, original.sha.slice(0, 10)]) {
    const fix = commit(3, 1, "fix: repair\n\nFixes: #1");
    fix.prs[0]!.body = "Blocks-Promotion: " + target;
    const plan = selectPromotion(input([unrelated, original, fix]));
    expect(plan.sha).toBe(unrelated.sha);
    expect(plan.holds.map((hold) => hold.sha)).toEqual([original.sha]);
  }
});

test("only promotion trailers and standard revert lines link changes", () => {
  const sha = "abc1234567890";
  expect(promotionLinks("Blocks-Promotion: #68\nBlocks-Promotion: " + sha)).toEqual({ prs: [68], shas: [sha] });
  expect(promotionLinks("This reverts commit " + sha + ".")).toEqual({ prs: [], shas: [sha] });

  for (const text of [
    "Fixes: #68",
    "Refs: #68",
    "Refs: " + sha,
    "Closes #68",
    "Related: #68",
    "Fixes an earlier change: #68",
    "See Blocks-Promotion: #68",
    "Blocks-Promotion: #68 and unrelated work",
    "Blocks-Promotion: abc12",
    "Blocks-Promotion:\n#68",
  ]) {
    expect(promotionLinks(text)).toEqual({ prs: [], shas: [] });
  }
});

test("stable also waits for known dev fixes that have not reached beta yet", () => {
  const beta = commit(1, 200);
  beta.release = { tag: "v0.2.0-beta.1", readyAt: now - 25 * HOUR };
  const fix = commit(2, 1, "fix: beta defect\n\nBlocks-Promotion: #1");
  const data = { ...stableInput([beta], beta), pendingFixes: [fix] };
  expect(selectPromotion(data).sha).toBe(target);
});

test("a revert holds its original SHA even without overlapping files", () => {
  const original = commit(1, 8);
  const revert = commit(2, 1, `revert: feature\n\nThis reverts commit ${original.sha}.`);
  expect(selectPromotion(input([original, revert])).sha).toBe(target);
});

test("fixpoint handles chains, readiness fallback, and promotion-hold without splitting old fixes", () => {
  const feature = commit(1, 9, "feat: original");
  const fix1 = commit(2, 7, "fix: follow-up\n\nBlocks-Promotion: #1");
  const fix2 = commit(3, 1, "fix: follow-up\n\nBlocks-Promotion: #2");
  expect(selectPromotion(input([feature, fix1, fix2])).sha).toBe(target);
  const heldFix = { ...fix1, prs: [{ number: 2, body: "", hold: true }] };
  expect(selectPromotion(input([feature, heldFix])).sha).toBe(target);
  expect(selectPromotion(input([feature, { ...fix1, green: false }])).sha).toBe(target);
  const untaggedFix = { ...fix1 };
  delete untaggedFix.release;
  expect(selectPromotion(input([{ ...feature, green: false }, untaggedFix])).sha).toBe(fix1.sha);
});

test("pause, labels and release-blockers never expire; only active holds raise starvation", () => {
  const feature = commit(1, 240);
  const fix = commit(2, 1, "fix: follow-up\n\nBlocks-Promotion: #1");
  expect(selectPromotion({ ...input([feature]), paused: true }).reason).toBe("AUTO_PROMOTION=off");
  expect(selectPromotion({ ...input([feature]), blockers: [7] }).sha).toBe(target);
  expect(selectPromotion({ ...input([feature]), blockers: [7] }).starved).toBe(true);
  expect(selectPromotion(input([feature, fix])).starved).toBe(false);
  feature.prs[0]!.hold = true;
  expect(selectPromotion(input([feature, fix])).sha).toBe(target);
  expect(selectPromotion(input([feature, fix])).starved).toBe(true);
  expect(selectPromotion(input([feature, fix])).expiredHolds).toEqual([]);
  expect(selectPromotion(input([commit(1, 30), fix])).starved).toBe(false);
});

test("a follow-up hold expires exactly four hours after beta eligibility", () => {
  const feature = commit(1, 10);

  for (const message of [
    "fix: repair\n\nBlocks-Promotion: #1",
    "perf: repair\n\nBlocks-Promotion: #1",
    "revert: feature\n\nThis reverts commit " + feature.sha + ".",
  ]) {
    const fix = commit(2, 1, message);
    const data = input([feature, fix]);
    const held = selectPromotion({ ...data, now: now - 1 });

    expect(held.sha).toBe(target);
    expect(held.holds[0]?.since).toBe(feature.landedAt + DEV_NEXT_SOAK_MS);
    expect(held.holds[0]?.expiresAt).toBe(now);
    const expired = selectPromotion(data);

    expect(expired.sha).toBe(feature.sha);
    expect(expired.holds).toEqual([]);
    expect(expired.expiredHolds).toEqual(held.holds);
  }
});

test("stable pending dev fixes expire four hours after stable eligibility, including untagged ancestors", () => {
  const feature = commit(1, 500);
  delete feature.release;
  const beta = commit(2, 200, "feat: beta");
  beta.release = { tag: "v0.2.0-beta.1", readyAt: now - 28 * HOUR };
  const fix = commit(3, 1, "fix: pending repair\n\nBlocks-Promotion: #1");
  const data = { ...stableInput([feature, beta], beta), pendingFixes: [fix] };
  const held = selectPromotion({ ...data, now: now - 1 });
  expect(held.sha).toBe(target);
  expect(held.holds[0]?.since).toBe(now - 4 * HOUR);
  const expired = selectPromotion(data);
  expect(expired.sha).toBe(beta.sha);
  expect(expired.expiredHolds).toEqual(held.holds);
});

test("chains cannot restart the cap of the held change, and expired evidence is not duplicated", () => {
  const feature = commit(1, 100);
  const fix1 = commit(2, 8, "fix: first repair\n\nBlocks-Promotion: #1");
  const fix2 = commit(3, 1, "fix: second repair\n\nBlocks-Promotion: #2");
  const plan = selectPromotion(input([feature, fix1, fix2]));
  expect(plan.sha).toBe(feature.sha);
  expect(plan.holds.map((hold) => hold.sha)).toEqual([fix1.sha]);
  expect(plan.expiredHolds.map((hold) => hold.sha)).toEqual([feature.sha]);
  expect(selectPromotion({ ...input([feature, fix1, fix2]), now: now + 2 * HOUR }).sha).toBe(fix1.sha);
});

test("a qualifying revert never lets its original ship alone after a hold or readiness fallback", () => {
  const feature = commit(1, 240);
  const revert = commit(2, 200, `revert: feature\n\nThis reverts commit ${feature.sha}.`);
  expect(selectPromotion(input([feature, revert])).sha).toBe(revert.sha);
  expect(selectPromotion(input([feature, { ...revert, green: false }])).sha).toBe(target);
  revert.prs[0]!.hold = true;
  expect(selectPromotion(input([feature, revert])).sha).toBe(target);
});

test("expiry cannot bypass exact-commit Release success or the beta burn-in", () => {
  const feature = commit(1, 500);
  const fix = commit(2, 1, "fix: pending repair\n\nBlocks-Promotion: #1");
  expect(selectPromotion(input([{ ...feature, green: false }, fix])).sha).toBe(target);
  feature.release = { tag: "v0.2.0-beta.1", readyAt: now - 23 * HOUR };
  expect(selectPromotion({ ...stableInput([feature], feature), pendingFixes: [fix] }).sha).toBe(target);
});

test("stable selects only the active beta after its own burn-in and green Release", () => {
  const old = commit(1, 200);
  old.release = { tag: "v0.2.0-beta.1", readyAt: now - DAY };
  const young = commit(2, 190, "feat: newer");
  young.release = { tag: "v0.2.0-beta.2", readyAt: now - 23 * HOUR };
  const data = stableInput([old, young], young);
  expect(selectPromotion(data).sha).toBe(target);
  expect(selectPromotion({ ...data, now: now + HOUR }).sha).toBe(young.sha);
  expect(selectPromotion({ ...data, now: now + HOUR, commits: [old, { ...young, green: false }] }).sha).toBe(target);
});

test("empty histories, young commits and failed latest CI are no-ops; tags are preferred", () => {
  expect(selectPromotion(input([])).sha).toBe(target);
  expect(selectPromotion(input([commit(1, 1)])).sha).toBe(target);
  expect(selectPromotion(input([{ ...commit(1, 48), green: false }])).sha).toBe(target);
  const old = commit(1, 48);
  const untagged = commit(2, 30, "docs: describe");
  delete untagged.release;
  expect(selectPromotion(input([old, untagged])).sha).toBe(old.sha);
});
