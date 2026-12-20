import { SnapshotWriter } from "@canopy/transport";
import { writeWorkerFrame, type GatewayLink } from "../gateway-link/link.ts";
import { create, toJson } from "@bufbuild/protobuf";
import {
  AgentEnvironmentReportSchema,
  EnvironmentSkillStatusSchema,
  type AgentEnvironmentDesired,
  type AgentEnvironmentReport,
  type PreviewLocalSkill,
} from "@canopy/contracts";
import { ENVIRONMENT_CONTENT_BYTES, environmentDigest } from "@canopy/domain/agent-environment";
import { canPreviewSkillConflict } from "@canopy/domain/environment-library";
import { isSkillHarness } from "@canopy/domain/harnesses";
import { InstructionLedger } from "./ledger.ts";
import { instructionTargets, type EnvironmentHomes } from "./targets.ts";
import { reconcileInstruction } from "./reconcile.ts";
import { SkillLedger } from "./skill-ledger.ts";
import { finishScan, inventorySkillSteps } from "./skill-inventory.ts";
import { validateSkillFiles, SKILL_TOTAL_BYTES } from "@canopy/domain/skill-artifact";
import { validatePluginFiles } from "@canopy/domain/plugin-artifact";
import { WorkerPlugins } from "./plugins.ts";
import { copyChanged } from "./skill-directory.ts";
import { previewLocalSkillCopy } from "./skill-preview.ts";
import { deviceSkillInventoryRoots } from "./skill-targets.ts";

export function environmentReporter(currentLink: () => GatewayLink | undefined) {
  const writer = new SnapshotWriter();

  return (value: AgentEnvironmentReport) => {
    const link = currentLink();

    if (link)
      void writer
        .write(
          value.revision,
          (signal) => writeWorkerFrame(link, { case: "agentEnvironment", value }, { signal }),
          true,
        )
        .catch(() => link.close());
  };
}

/** Reconcile only owner-approved immutable artifacts; never execute their scripts or install dependencies. */
export class WorkerAgentEnvironment {
  readonly ledger: InstructionLedger;
  readonly skills: SkillLedger;
  readonly plugins: WorkerPlugins;
  #desired: AgentEnvironmentDesired | undefined;
  #last = "";
  #deviceCopies: AgentEnvironmentReport["skills"] = [];
  #skillInventoryRevision: bigint | undefined;
  #timer: ReturnType<typeof setInterval>;
  #continuation: ReturnType<typeof setImmediate> | undefined;

  constructor(
    readonly options: {
      homes: () => EnvironmentHomes;
      send: (report: AgentEnvironmentReport) => void;
    },
  ) {
    this.ledger = new InstructionLedger(options.homes().dataDir);
    this.skills = new SkillLedger(options.homes().dataDir);
    this.plugins = new WorkerPlugins(options.homes().dataDir);
    this.#timer = setInterval(() => this.#poll(), 15_000);
    this.#timer.unref();
  }

  apply(desired: AgentEnvironmentDesired): void {
    if (this.#desired && desired.revision < this.#desired.revision) return;

    if (
      desired.instructions.length > 4 ||
      desired.resolutions.length > 128 ||
      desired.instructions.some(
        (i) =>
          !["claude", "codex"].includes(i.harness) ||
          Buffer.byteLength(i.content) > ENVIRONMENT_CONTENT_BYTES ||
          environmentDigest(i.content) !== i.checksum,
      )
    )
      return;

    try {
      if (
        desired.skills.length > 100 ||
        desired.skillResolutions.length > 512 ||
        desired.plugins.length > 100 ||
        desired.pluginResolutions.length > 512
      )
        return;
      let total = 0;

      for (const skill of desired.skills) {
        if (
          !skill.artifact ||
          !skill.id ||
          !skill.version ||
          !skill.harnesses.length ||
          skill.harnesses.some((h) => !isSkillHarness(h))
        )
          return;
        const validated = validateSkillFiles(skill.artifact.files);

        if (validated.checksum !== skill.artifact.checksum || validated.name !== skill.artifact.name) return;
        total += skill.artifact.files.reduce((sum, file) => sum + file.content.length, 0);

        if (total > SKILL_TOTAL_BYTES) return;
        // Use verified per-file checksums, never those supplied by a remote caller.
        skill.artifact = validated;
      }

      let pluginBytes = 0;

      for (const plugin of desired.plugins) {
        if (
          !plugin.artifact ||
          !/^[a-f0-9-]{36}$/.test(plugin.id) ||
          !plugin.version ||
          !plugin.harnesses.length ||
          plugin.harnesses.some((h) => !["claude", "codex"].includes(h))
        )
          return;
        const validated = validatePluginFiles(plugin.artifact.files);

        if (validated.checksum !== plugin.artifact.checksum || validated.name !== plugin.artifact.name) return;
        plugin.artifact = validated;
        pluginBytes += validated.files.reduce((sum, f) => sum + f.content.length, 0);

        if (pluginBytes > SKILL_TOTAL_BYTES) return;
      }
    } catch {
      return;
    }

    this.#desired = desired;
    this.refresh(true);
  }

  previewLocalSkill({ targetId, archiveToken, expectedRevision, skillId }: PreviewLocalSkill) {
    const status = this.#deviceCopies.find((copy) => copy.targetId === targetId);

    if (
      this.#skillInventoryRevision !== expectedRevision ||
      !status ||
      status.skillId !== skillId ||
      (skillId ? !canPreviewSkillConflict(status) : status.status !== "local") ||
      status.owned ||
      !archiveToken ||
      status.archiveToken !== archiveToken
    )
      throw copyChanged();

    return previewLocalSkillCopy(status, deviceSkillInventoryRoots(this.options.homes()));
  }

  // Only periodic reconciliation can yield. A new assignment or home configuration must
  // supersede the entire pending scan before another target can touch the old destinations.
  #poll(): void {
    if (this.#continuation || !this.#desired) return;
    const steps = this.#scan(false);

    const resume = () => {
      this.#continuation = undefined;
      const until = performance.now() + 4;

      do {
        if (steps.next().done) return;
      } while (performance.now() < until);

      this.#continuation = setImmediate(resume);
      this.#continuation.unref();
    };

    resume();
  }

  #cancelPoll(): void {
    if (this.#continuation) clearImmediate(this.#continuation);
    this.#continuation = undefined;
  }

  refresh(force = false): void {
    this.#cancelPoll();
    finishScan(this.#scan(force));
  }

  *#scan(force: boolean) {
    if (!this.#desired) return;
    const desired = this.#desired;
    const report = create(AgentEnvironmentReportSchema, { revision: desired.revision });

    try {
      report.files = instructionTargets(desired, this.options.homes(), this.ledger).map((target) =>
        reconcileInstruction(
          target,
          this.ledger,
          desired.resolutions.find((r) => r.targetId === target.targetId),
        ),
      );
    } catch (error) {
      report.files.push(
        create(AgentEnvironmentReportSchema, {
          files: [
            {
              status: "error",
              detail: error instanceof Error ? error.message : "Couldn't resolve the instruction destinations.",
            },
          ],
        }).files[0]!,
      );
    }

    try {
      const unassigned = this.#deviceCopies.filter((copy) => !copy.skillId);
      const inventory = yield* inventorySkillSteps(desired, this.options.homes(), this.skills, unassigned);
      report.skills = inventory.skills;
      report.skillInventoryScanned = inventory.scanned;
      this.#deviceCopies = report.skills.filter(
        (status) => status.scope === "device" && (!status.skillId || canPreviewSkillConflict(status)),
      );
      this.#skillInventoryRevision = report.revision;
    } catch (error) {
      this.#skillInventoryRevision = undefined;
      report.skills.push(
        create(AgentEnvironmentReportSchema, {
          skills: [
            {
              status: "error",
              detail: error instanceof Error ? error.message : "Couldn't resolve skill destinations.",
            },
          ],
        }).skills[0]!,
      );
    }

    try {
      report.plugins = this.plugins.reconcile(desired, this.options.homes());
    } catch {
      report.plugins = [
        create(EnvironmentSkillStatusSchema, {
          status: "error",
          detail:
            "Couldn't reconcile plugins. Existing files were preserved; check the ownership journal and destinations.",
        }),
      ];
    }

    boundComparisons([...report.skills, ...report.plugins]);
    // Resolutions authorize one attempt against previewed bytes, never future local edits.
    desired.resolutions = [];
    desired.skillResolutions = [];
    desired.pluginResolutions = [];

    const checksum = environmentDigest(JSON.stringify(toJson(AgentEnvironmentReportSchema, report)));

    if (force || checksum !== this.#last) {
      this.#last = checksum;
      this.options.send(report);
    }
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#cancelPoll();
  }
}

/** Skills and plugins share one report bound even when the same bundle targets many homes. */
function boundComparisons(statuses: AgentEnvironmentReport["skills"]): void {
  if (!statuses.some((status) => status.managedFiles.length || status.desiredFiles.length)) return;
  let bytes = 0;

  for (const status of statuses) {
    const size = Buffer.byteLength(JSON.stringify(toJson(EnvironmentSkillStatusSchema, status)));

    if ((status.managedFiles.length || status.desiredFiles.length) && bytes + size > 96 * 1024 * 1024) {
      status.managedFiles = [];
      status.desiredFiles = [];
      status.importable = false;
      status.status = "error";
      status.detail =
        "Other comparisons fill this report. Resolve those conflicts first to compare this item. Its files were preserved.";
    } else bytes += size;
  }
}
