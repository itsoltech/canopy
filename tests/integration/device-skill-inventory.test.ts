import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { create, toJsonString } from "@bufbuild/protobuf";
import {
  AgentEnvironmentDesiredSchema,
  AgentEnvironmentReportSchema,
  EnvironmentResolutionSchema,
  EnvironmentSkillStatusSchema,
  type EnvironmentSkillStatus,
} from "@canopy/contracts";
import { environmentDigest } from "@canopy/domain/agent-environment";
import { validateSkillFiles } from "@canopy/domain/skill-artifact";
import { tempDirs } from "@canopy/testing";
import { WorkerAgentEnvironment } from "../../apps/worker/src/agent-environment/index.ts";
import { inventorySkills } from "../../apps/worker/src/agent-environment/skill-inventory.ts";
import { SkillLedger } from "../../apps/worker/src/agent-environment/skill-ledger.ts";
import { archiveSkillCopy } from "../../apps/worker/src/agent-environment/skill-archive.ts";
import { withSkillDirectory } from "../../apps/worker/src/agent-environment/skill-directory.ts";
import { skillTargets } from "../../apps/worker/src/agent-environment/skill-targets.ts";
import { reconcileSkill } from "../../apps/worker/src/agent-environment/skill-reconcile.ts";
import { skillFiles } from "./support/agent-skills.ts";

const scratch = tempDirs();

function fixture() {
  const parent = realpathSync(scratch("canopy-skill-inventory-"));
  const dataDir = join(parent, "worker");

  const homes = {
    config: undefined,
    dataDir,
    deviceHomes: { claude: join(parent, ".claude"), codex: join(parent, ".codex"), grok: join(parent, ".grok") },
  };

  const ledger = new SkillLedger(dataDir);
  const desired = create(AgentEnvironmentDesiredSchema);
  const root = join(homes.deviceHomes.claude, "skills");
  const name = "code-review";
  const path = join(root, name);
  mkdirSync(root, { recursive: true });

  const assign = () => {
    desired.skills = create(AgentEnvironmentDesiredSchema, {
      skills: [
        {
          id: Bun.randomUUIDv7(),
          version: 1n,
          harnesses: ["claude"],
          deviceHome: true,
          artifact: validateSkillFiles(skillFiles()),
        },
      ],
    }).skills;
  };

  const refresh = () => inventorySkills(desired, homes, ledger);

  const archive = (status: EnvironmentSkillStatus) => {
    desired.skillResolutions = [
      create(EnvironmentResolutionSchema, {
        targetId: status.targetId,
        action: "archive",
        observedChecksum: status.archiveToken,
        desiredChecksum: status.desiredChecksum,
      }),
    ];

    return refresh();
  };

  const recovery = (status: EnvironmentSkillStatus) =>
    join(dirname(dirname(status.path)), ".canopy-skill-archive", status.archiveToken, basename(status.path));

  const add = (folder = path) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "private local document");
  };

  return { parent, homes, ledger, desired, root, path, name, assign, refresh, archive, add, recovery };
}

describe("device skill inventory", () => {
  test("missing CLI homes count as empty roots and assigned skills create their destinations", () => {
    const f = fixture();
    rmSync(f.homes.deviceHomes.claude, { recursive: true });
    expect(f.refresh()).toEqual({ skills: [], scanned: true });
    f.assign();
    f.desired.skills[0]!.harnesses = ["claude", "codex", "grok"];

    const report = f.refresh();
    expect(report.scanned).toBe(true);
    expect(report.skills.map((skill) => skill.status)).toEqual(["applied", "applied", "applied"]);

    for (const skill of report.skills) expect(existsSync(join(skill.path, "SKILL.md"))).toBe(true);
  });

  test("a nested Canopy skill can be updated, unassigned and installed again after restart", () => {
    const f = fixture();
    f.assign();
    const skill = f.desired.skills[0]!;
    skill.platformHome = true;
    const files = skillFiles();
    const script = files[1]!;
    script.path = "tools/scripts/check.sh";
    skill.artifact = validateSkillFiles(files);
    const installed = f.refresh().skills;
    expect(installed.map((s) => s.status)).toEqual(["applied", "applied"]);

    script.path = "commands/check.sh";
    skill.artifact = validateSkillFiles(files);
    skill.version++;
    expect(f.refresh().skills.map((s) => s.status)).toEqual(["applied", "applied"]);

    for (const { path } of installed) {
      expect(existsSync(join(path, "tools"))).toBe(false);
      expect(readFileSync(join(path, "commands/check.sh"))).toEqual(Buffer.from(script.content));
    }

    f.desired.skills = [];
    expect(f.refresh().skills.map((s) => s.status)).toEqual(["removed", "removed"]);

    for (const { path } of installed) expect(existsSync(path)).toBe(false);

    f.desired.skills = [skill];
    const restarted = new SkillLedger(f.homes.dataDir);
    const reapplied = inventorySkills(f.desired, f.homes, restarted);
    expect(reapplied.skills.map((s) => [s.status, s.owned])).toEqual([
      ["applied", true],
      ["applied", true],
    ]);

    for (const { path } of installed)
      expect(readFileSync(join(path, "SKILL.md"))).toEqual(Buffer.from(files[0]!.content));
  });

  test("an old empty folder without ownership can be archived before the assigned skill is installed", () => {
    const f = fixture();
    mkdirSync(join(f.path, "scripts"), { recursive: true });
    f.assign();
    const conflict = f.refresh().skills[0]!;
    expect(conflict).toMatchObject({ path: f.path, status: "drift", owned: false });
    expect(existsSync(join(f.path, "SKILL.md"))).toBe(false);
    expect(f.archive(conflict).skills[0]).toMatchObject({ path: f.path, status: "applied", owned: true });
    expect(existsSync(join(f.recovery(conflict), "scripts"))).toBe(true);
    expect(readFileSync(join(f.path, "scripts/check.sh"))).toEqual(Buffer.from(skillFiles()[1]!.content));
  });

  test("lists independent device entries and archives only the selected snapshot", () => {
    const f = fixture();
    f.add();
    const other = join(f.homes.deviceHomes.codex, "skills", f.name);
    f.add(other);
    f.add(join(f.root, ".system"));
    mkdirSync(join(f.root, "not-a-skill"));
    writeFileSync(join(f.path, "notes"), "private attachment");
    const inventory = f.refresh();
    expect(inventory.scanned).toBe(true);
    expect(inventory.skills.map((s) => s.path).sort()).toEqual([f.path, other].sort());
    const local = inventory.skills.find((s) => s.path === f.path)!;
    expect(local).toMatchObject({
      status: "local",
      skillId: "",
      scope: "device",
      harness: "claude",
      localName: f.name,
      targetId: environmentDigest(`skill:${f.path}`),
      managedFiles: [],
      desiredFiles: [],
    });
    expect(toJsonString(EnvironmentSkillStatusSchema, local)).not.toContain("private ");
    writeFileSync(join(f.path, "notes"), "changed attachment");
    // The inventory compares metadata. Make this same-size edit observable on coarse timestamp filesystems.
    utimesSync(join(f.path, "notes"), 1, 1);
    const stale = f.archive(local).skills.find((s) => s.path === f.path)!;
    expect(stale.detail).toContain("changed");
    expect(stale.archiveToken).not.toBe(local.archiveToken);
    expect(f.archive(stale).skills.map((s) => s.path)).toEqual([other]);
    expect(readFileSync(join(f.recovery(stale), "notes"), "utf8")).toBe("changed attachment");
    f.add();
    expect(f.archive(stale).skills.find((s) => s.path === f.path)?.status).toBe("error");
    expect(existsSync(join(f.path, "SKILL.md"))).toBe(true);
  });

  test("moves the symlink entry, including a dangling link, then installs the assigned library copy", () => {
    const f = fixture();
    const outside = join(f.parent, "private");
    f.add(outside);
    symlinkSync(outside, f.path, "dir");
    f.assign();
    const conflict = f.refresh().skills[0]!;
    expect(conflict).toMatchObject({ status: "error", localName: f.name, owned: false, localLink: true });
    const archive = f.recovery(conflict);
    expect(f.archive(conflict).skills[0]).toMatchObject({ status: "applied", owned: true, archiveToken: "" });
    expect(lstatSync(archive).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(outside, "SKILL.md"), "utf8")).toBe("private local document");
    expect(f.archive(conflict).skills[0]?.status).toBe("applied");
    expect(readFileSync(join(f.path, "SKILL.md"), "utf8")).toContain("Review the patch");
    const link = join(f.root, "missing");
    symlinkSync(join(f.parent, "missing"), link, "dir");
    const dangling = f.refresh().skills.find((s) => s.path === link)!;
    expect(dangling.status).toBe("local");
    f.archive(dangling);
    expect(lstatSync(f.recovery(dangling)).isSymbolicLink()).toBe(true);
  });

  test("refuses changed assignments, unsafe roots and a substituted archive directory", () => {
    const f = fixture();
    f.add();
    const local = f.refresh().skills[0]!;
    f.assign();
    expect(f.archive(local).skills[0]?.detail).toContain("assignment changed");
    f.desired.skillResolutions = [];
    const assigned = f.refresh().skills[0]!;
    const external = join(f.parent, "external");
    mkdirSync(external);
    symlinkSync(external, join(dirname(f.root), ".canopy-skill-archive"), "dir");
    expect(f.archive(assigned).skills[0]?.status).toBe("error");
    expect(existsSync(f.path)).toBe(true);
    renameSync(f.root, join(external, "original"));
    symlinkSync(join(external, "original"), f.root, "dir");
    const incomplete = f.archive(assigned);
    expect(incomplete.scanned).toBe(false);
    expect(incomplete.skills[0]?.archiveToken).toBe("");
    expect(readFileSync(join(external, "original", f.name, "SKILL.md"), "utf8")).toBe("private local document");
  });

  test("a platform archive requires gateway support and a private home at the time of the move", () => {
    const f = fixture();
    f.assign();
    const skill = f.desired.skills[0]!;
    skill.deviceHome = false;
    skill.platformHome = true;
    const home = join(f.homes.dataDir, "claude-home");
    const path = join(home, "canopy-environment", "skills", f.name);
    f.add(path);
    expect(f.refresh().skills[0]).toMatchObject({ path, status: "drift", archiveToken: "" });
    f.desired.platformSkillArchives = true;
    const conflict = f.refresh().skills[0]!;
    expect(conflict.archiveToken).toHaveLength(64);

    // A CLI home starts sharing the previously private location through an alias.
    mkdirSync(f.homes.deviceHomes.codex, { recursive: true });
    symlinkSync(dirname(path), join(f.homes.deviceHomes.codex, "skills"), "dir");
    const shared = f.archive(conflict).skills.find((file) => file.path === path);
    expect(shared).toMatchObject({ status: "drift", archiveToken: "", owned: false });
    expect(readFileSync(join(path, "SKILL.md"), "utf8")).toBe("private local document");
  });

  test("migrates a previous keep decision, then reports it as a standalone copy when unassigned", () => {
    const f = fixture();
    f.add();
    f.assign();
    const target = skillTargets(f.desired, f.homes, f.ledger)[0]!;
    const old = reconcileSkill(target, f.ledger);
    expect(
      reconcileSkill(
        target,
        f.ledger,
        create(EnvironmentResolutionSchema, {
          action: "keep",
          observedChecksum: old.observedChecksum,
          desiredChecksum: old.desiredChecksum,
        }),
      ).status,
    ).toBe("kept");
    expect(f.refresh().skills[0]?.status).toBe("kept");
    f.desired.skills = [];
    const unassigned = f.refresh().skills[0]!;
    expect(unassigned).toMatchObject({ status: "local", skillId: "", desiredChecksum: "", version: 0n });
    expect(f.ledger.entries.size).toBe(0);
    expect(f.archive(unassigned).skills).toEqual([]);
  });

  test("preserves an entry replaced during the move without overwriting a concurrent recreation", () => {
    const f = fixture();
    f.add();
    const local = f.refresh().skills[0]!;
    withSkillDirectory(dirname(f.root), (home) => {
      const root = home.child(basename(f.root));

      try {
        const racingRoot = {
          ...root,
          move(name: string, destination: typeof root) {
            renameSync(f.path, join(f.parent, "original"));
            f.add();
            writeFileSync(join(f.path, "SKILL.md"), "substituted");
            root.move(name, destination);
            f.add();
            writeFileSync(join(f.path, "SKILL.md"), "recreated");
          },
        };

        expect(() => archiveSkillCopy(home, racingRoot, f.name, local.targetId, local.archiveToken)).toThrow(
          "Recover it from",
        );
      } finally {
        root.close();
      }
    });
    expect(readFileSync(join(f.path, "SKILL.md"), "utf8")).toBe("recreated");
    expect(readFileSync(join(f.recovery(local), "SKILL.md"), "utf8")).toBe("substituted");
  });

  test("reports a failed archive when the previously listed standalone root becomes a symlink", () => {
    const f = fixture();
    f.add();
    let result = create(AgentEnvironmentReportSchema);

    const environment = new WorkerAgentEnvironment({
      homes: () => f.homes,
      send: (report) => {
        result = report;
      },
    });

    try {
      environment.apply(f.desired);
      expect(result.skillInventoryScanned).toBe(true);
      const local = result.skills[0]!;
      renameSync(f.root, join(f.parent, "elsewhere"));
      symlinkSync(join(f.parent, "elsewhere"), f.root, "dir");
      f.desired.skillResolutions = [
        create(EnvironmentResolutionSchema, {
          targetId: local.targetId,
          action: "archive",
          observedChecksum: local.archiveToken,
        }),
      ];
      environment.apply(f.desired);
      expect(result.skillInventoryScanned).toBe(false);
      expect(result.skills[0]).toMatchObject({ targetId: local.targetId, status: "error", archiveToken: "" });
      expect(result.skills[0]?.detail).toContain("Couldn't move");
      expect(existsSync(join(f.parent, "elsewhere", f.name, "SKILL.md"))).toBe(true);
    } finally {
      environment.stop();
    }
  });

  test("an unreadable ownership ledger and interrupted installation disable archival", () => {
    const f = fixture();
    f.add();
    const targetId = environmentDigest(`skill:${f.path}`);
    const journal = join(f.root, `.canopy-${targetId}-transaction.json`);
    writeFileSync(journal, "{}");
    expect(f.refresh().skills[0]?.archiveToken).toBe("");
    rmSync(journal);
    f.ledger.problem = "The ownership ledger is unreadable.";
    expect(f.refresh().skills[0]?.archiveToken).toBe("");
    expect(existsSync(f.path)).toBe(true);
  });

  test("relocates owned Antigravity skills and updates them cleanly after CLI migrates to sibling config/skills", () => {
    const f = fixture();
    const gemini = join(f.parent, ".gemini");
    const legacyHome = join(gemini, "antigravity-cli");
    const legacyRoot = join(legacyHome, "skills");
    const config = join(gemini, "config");
    const migratedRoot = join(config, "skills");
    const homes = { ...f.homes, deviceHomes: { ...f.homes.deviceHomes, antigravity: legacyHome } };

    f.assign();
    const skill = f.desired.skills[0]!;
    skill.harnesses = ["antigravity"];

    const initial = inventorySkills(f.desired, homes, f.ledger);
    expect(initial.scanned).toBe(true);
    expect(initial.skills[0]).toMatchObject({ path: join(legacyRoot, f.name), status: "applied", owned: true });

    // Simulate Antigravity CLI 1.5+ migrating antigravity-cli/skills -> config/skills and leaving a symlink.
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, ".migrated"), "");
    renameSync(legacyRoot, migratedRoot);
    symlinkSync(migratedRoot, legacyRoot, process.platform === "win32" ? "junction" : "dir");

    const updatedFiles = skillFiles();
    updatedFiles[0]!.content = Buffer.from("---\nname: code-review\ndescription: v2\n---\nUpdated\n");
    skill.version = 2n;
    skill.artifact = validateSkillFiles(updatedFiles);

    const migrated = inventorySkills(f.desired, homes, f.ledger);
    expect(migrated.scanned).toBe(true);
    expect(migrated.skills).toHaveLength(1);
    expect(migrated.skills[0]).toMatchObject({ path: join(migratedRoot, f.name), status: "applied", owned: true });
    expect(readFileSync(join(migratedRoot, f.name, "SKILL.md"), "utf8")).toContain("Updated");
    expect(f.ledger.entries.size).toBe(1);
    expect(f.ledger.entries.has(environmentDigest(`skill:${join(migratedRoot, f.name)}`))).toBe(true);

    // Unassigning removes the relocated owned copy cleanly.
    f.desired.skills = [];
    const removed = inventorySkills(f.desired, homes, f.ledger);
    expect(removed.scanned).toBe(true);
    expect(removed.skills[0]).toMatchObject({ path: join(migratedRoot, f.name), status: "removed" });
    expect(existsSync(join(migratedRoot, f.name))).toBe(false);
    expect(f.ledger.entries.size).toBe(0);
  });

  test("uses sibling config/skills on a fresh migrated Antigravity CLI home without a legacy skills link", () => {
    const f = fixture();
    const gemini = join(f.parent, ".gemini");
    const legacyHome = join(gemini, "antigravity-cli");
    const config = join(gemini, "config");
    const migratedRoot = join(config, "skills");
    mkdirSync(legacyHome, { recursive: true });
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, ".migrated"), "");
    const homes = { ...f.homes, deviceHomes: { ...f.homes.deviceHomes, antigravity: legacyHome } };

    f.assign();
    f.desired.skills[0]!.harnesses = ["antigravity"];
    const report = inventorySkills(f.desired, homes, f.ledger);
    expect(report.scanned).toBe(true);
    expect(report.skills[0]).toMatchObject({ path: join(migratedRoot, f.name), status: "applied", owned: true });
    expect(existsSync(join(migratedRoot, f.name, "SKILL.md"))).toBe(true);
  });

  test("fails closed on foreign Antigravity links, conflicting live roots, and locally edited migrated copies", () => {
    // 1. Foreign symlink must not be overridden by .migrated.
    const foreign = fixture();
    const fGemini = join(foreign.parent, ".gemini");
    const fLegacyHome = join(fGemini, "antigravity-cli");
    const fConfig = join(fGemini, "config");
    const outside = join(foreign.parent, "outside-skills");
    mkdirSync(fLegacyHome, { recursive: true });
    mkdirSync(fConfig, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(fConfig, ".migrated"), "");
    symlinkSync(outside, join(fLegacyHome, "skills"), process.platform === "win32" ? "junction" : "dir");
    const fHomes = { ...foreign.homes, deviceHomes: { ...foreign.homes.deviceHomes, antigravity: fLegacyHome } };
    foreign.assign();
    foreign.desired.skills[0]!.harnesses = ["antigravity"];
    const foreignReport = inventorySkills(foreign.desired, fHomes, foreign.ledger);
    expect(foreignReport.scanned).toBe(false);
    expect(foreignReport.skills[0]).toMatchObject({ path: join(fLegacyHome, "skills", foreign.name), status: "error" });

    // 2. Locally edited migrated copy is not silently adopted or overwritten.
    const edited = fixture();
    const eGemini = join(edited.parent, ".gemini");
    const eLegacyHome = join(eGemini, "antigravity-cli");
    const eLegacyRoot = join(eLegacyHome, "skills");
    const eConfig = join(eGemini, "config");
    const eMigratedRoot = join(eConfig, "skills");
    const eHomes = { ...edited.homes, deviceHomes: { ...edited.homes.deviceHomes, antigravity: eLegacyHome } };
    edited.assign();
    edited.desired.skills[0]!.harnesses = ["antigravity"];
    expect(inventorySkills(edited.desired, eHomes, edited.ledger).skills[0]?.status).toBe("applied");
    mkdirSync(eConfig, { recursive: true });
    writeFileSync(join(eConfig, ".migrated"), "");
    renameSync(eLegacyRoot, eMigratedRoot);
    symlinkSync(eMigratedRoot, eLegacyRoot, process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(eMigratedRoot, edited.name, "SKILL.md"), "user local edit");

    const editedReport = inventorySkills(edited.desired, eHomes, edited.ledger);
    const migratedStatus = editedReport.skills.find((s) => s.path === join(eMigratedRoot, edited.name));
    expect(migratedStatus).toMatchObject({ status: "drift", owned: false });
    expect(readFileSync(join(eMigratedRoot, edited.name, "SKILL.md"), "utf8")).toBe("user local edit");

    // 3. Conflicting live regular legacy root stays on legacy even if config/.migrated exists.
    const live = fixture();
    const lGemini = join(live.parent, ".gemini");
    const lLegacyHome = join(lGemini, "antigravity-cli");
    const lConfig = join(lGemini, "config");
    mkdirSync(join(lLegacyHome, "skills"), { recursive: true });
    mkdirSync(lConfig, { recursive: true });
    writeFileSync(join(lConfig, ".migrated"), "");
    const lHomes = { ...live.homes, deviceHomes: { ...live.homes.deviceHomes, antigravity: lLegacyHome } };
    live.assign();
    live.desired.skills[0]!.harnesses = ["antigravity"];
    expect(inventorySkills(live.desired, lHomes, live.ledger).skills[0]?.path).toBe(
      join(lLegacyHome, "skills", live.name),
    );
  });
});
