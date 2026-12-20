import { basename, dirname, join } from "node:path";
import type { AgentEnvironmentDesired, EnvironmentResolution, EnvironmentSkillStatus } from "@canopy/contracts";
import { environmentDigest } from "@canopy/domain/agent-environment";
import { antigravityDeviceSkillRoot, recoverAntigravitySkills } from "./antigravity-skill-root.ts";
import { copyStatus, localCopy } from "./local-skill.ts";
import type { InventoryBudget } from "./skill-archive.ts";
import { withSkillDirectory, type SkillDirectory } from "./skill-directory.ts";
import {
  antigravityDeviceHome,
  deviceSkillInventoryRoots,
  deviceSkillRoots,
  platformSkillArchiveHomes,
  skillTargets,
  type SkillTarget,
} from "./skill-targets.ts";
import { reconcileSkill } from "./skill-reconcile.ts";
import type { EnvironmentHomes } from "./targets.ts";
import type { SkillLedger } from "./skill-ledger.ts";

const journalName = (target: SkillTarget) => `.canopy-${target.targetId}-transaction.json`;

function withSkillRoot<T>(path: string, run: (home: SkillDirectory, root: SkillDirectory) => T) {
  return withSkillDirectory(dirname(path), (home) => {
    const name = basename(path);

    if (!home.entry(name)) return;
    const root = home.child(name);

    try {
      return run(home, root);
    } finally {
      root.close();
    }
  });
}

function reconcileTarget(
  target: SkillTarget,
  ledger: SkillLedger,
  archiveHome: string | undefined,
  action: EnvironmentResolution | undefined,
  budget: InventoryBudget,
) {
  const rootPath = dirname(target.path);
  const owned = ledger.entries.get(target.targetId)?.owned;

  if (!owned && !ledger.problem && !target.problem && (!target.desired || archiveHome)) {
    try {
      if (!target.desired) {
        const pending = withSkillRoot(rootPath, (_home, root) => root.entry(journalName(target)));

        if (!pending) {
          ledger.commit(target.targetId, undefined);

          return;
        }
      } else {
        const status = withSkillRoot(rootPath, (parent, root) => {
          // A pending swap may have installed a library copy before committing its ownership.
          if (root.entry(journalName(target))) return;

          if (archiveHome && archiveHome !== parent.path)
            return withSkillDirectory(archiveHome, (home) => localCopy(target, ledger, action, home, root, budget));

          return localCopy(target, ledger, action, parent, root, budget);
        });

        if (status) return status;
      }
    } catch {
      const failure = copyStatus(target);
      failure.detail =
        "Couldn't access this skill destination. Check its permissions and parent directories for symlinks.";

      return failure;
    }
  }

  const status = reconcileSkill(target, ledger, action);

  if (target.scope === "device") status.localName = basename(target.path);

  return status;
}

export function finishScan<T>(scan: Generator<void, T>): T {
  let step = scan.next();

  while (!step.done) step = scan.next();

  return step.value;
}

export function inventorySkills(...args: Parameters<typeof inventorySkillSteps>) {
  return finishScan(inventorySkillSteps(...args));
}

/** Each boundary is outside directory handles, journal writes and ownership checks. */
export function* inventorySkillSteps(
  desired: AgentEnvironmentDesired,
  homes: EnvironmentHomes,
  ledger: SkillLedger,
  previousLocal: readonly EnvironmentSkillStatus[] = [],
) {
  const antigravity = antigravityDeviceSkillRoot(antigravityDeviceHome(homes));

  if (antigravity.migratedFrom) recoverAntigravitySkills(ledger, antigravity.migratedFrom, antigravity.root);
  const resolvedRoots = deviceSkillRoots(homes, antigravity.root);
  const targets = skillTargets(desired, homes, ledger, resolvedRoots);
  const roots = deviceSkillInventoryRoots(homes, resolvedRoots);
  const platform = desired.platformSkillArchives ? platformSkillArchiveHomes(homes, targets, ledger) : undefined;
  const budget = { remaining: 8192 };
  const actions = new Map(desired.skillResolutions.map((action) => [action.targetId, action]));
  const skills: EnvironmentSkillStatus[] = [];
  let scanned = true;

  for (const target of targets) {
    const root = dirname(target.path);

    const archiveHome =
      target.scope === "device" && roots.has(root)
        ? dirname(root)
        : target.privateHome && platform?.has(target.privateHome)
          ? target.privateHome
          : undefined;

    const status = reconcileTarget(target, ledger, archiveHome, actions.get(target.targetId), budget);

    if (status) skills.push(status);
    yield;
  }

  const byPath = new Set(skills.map((status) => status.path));

  // Resolve a previewed local entry before unrelated discovered entries can fill the report, including when its root cannot be listed.
  // Only re-open names produced by this worker in its current CLI roots.
  for (const previous of previousLocal) {
    const action = actions.get(previous.targetId);

    if (action?.action !== "archive" || byPath.has(previous.path) || skills.length >= 512) continue;
    const rootPath = dirname(previous.path);

    const target = {
      targetId: previous.targetId,
      skillId: "",
      path: previous.path,
      harness: previous.harness,
      scope: "device",
    };

    try {
      if (!roots.has(rootPath)) throw new Error();
      const status = withSkillRoot(rootPath, (home, root) => localCopy(target, ledger, action, home, root, budget));

      if (status) {
        skills.push(status);
        byPath.add(previous.path);
      }
    } catch {
      const failure = copyStatus(target);
      failure.detail =
        "Couldn't move this copy. Check that its original CLI directory is available and contains no parent links.";
      skills.push(failure);
      byPath.add(previous.path);
    }

    actions.delete(previous.targetId);
  }

  for (const [path, harness] of roots) {
    try {
      withSkillRoot(path, (home, root) => {
        const knownEntries = new Set<string>();

        for (const target of byPath) {
          if (dirname(target) !== path) continue;
          const entry = root.entry(basename(target));

          if (entry) knownEntries.add(entry.identity);
        }

        for (const localName of root.names(2048)) {
          const copy = join(path, localName);

          if (localName.startsWith(".") || byPath.has(copy)) continue;
          // Case-insensitive volumes can return the assigned path under another spelling.
          const entry = root.entry(localName);

          if (!entry || knownEntries.has(entry.identity)) continue;

          if (skills.length >= 512) {
            scanned = false;
            break;
          }

          const targetId = environmentDigest(`skill:${copy}`);
          const target = { targetId, path: copy, skillId: "", harness, scope: "device" };
          const status = localCopy(target, ledger, actions.get(targetId), home, root, budget);

          if (status) skills.push(status);
        }
      });
    } catch {
      scanned = false;
    }

    yield;
  }

  return { skills, scanned };
}
