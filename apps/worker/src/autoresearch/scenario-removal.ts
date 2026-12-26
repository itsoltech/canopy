import { lstatSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseJson, parseObject } from "@canopy/domain/json";
import { z } from "zod";
import { configBytes, digestOf, readScenarioFile, scenarioError } from "./scenario-config.ts";
import { alive, ownsRunner } from "./scenario-process.ts";

const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const mismatch = () => scenarioError("The private scenario files don’t match this run.");
const busy = () => scenarioError("The scenario runner may still be active. Wait for it to finish.");
const pid = z.int().positive().max(0x7fffffff);

function verifyJob(job: string, workspace: string, digest: string) {
  if (!entry(job)?.isDirectory()) throw mismatch();
  const cancelled = join(job, "cancelled-before-start");
  const binding = parseObject(readScenarioFile(job, entry(cancelled) ? cancelled : join(job, "binding.json")));

  if (binding["workspace"] !== workspace || binding["digest"] !== digest) throw mismatch();

  if (entry(cancelled)) {
    if (readdirSync(job).length !== 1) throw mismatch();

    return;
  }

  const config = readScenarioFile(job, join(job, "scenario.json"), configBytes * 2);

  if (binding["snapshot"] !== digestOf(config)) throw mismatch();

  const baseline = join(job, "baseline.pid");

  if (entry(baseline)) {
    const checked = pid.safeParse(parseJson(readScenarioFile(job, baseline, 32)));

    if (!checked.success || alive(checked.data)) throw busy();
  }

  const root = join(job, "runs");

  if (!entry(root)?.isDirectory()) throw mismatch();

  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(dir.name)) throw mismatch();
    const file = join(root, dir.name, "control.json");

    if (!entry(file)) {
      if (!entry(baseline) || entry(join(root, dir.name, "state.json"))) throw busy();
      continue;
    }

    const record = parseObject(readScenarioFile(job, file, 64 * 1024));
    const owner = record["ownerPid"];

    if (owner == null && record["desiredState"] === "stopped") continue;

    if (!pid.safeParse(owner).success || alive(owner)) throw busy();
  }
}

// The receipt survives removal of the (possibly very large) checkpoint. The
// private staging path can be removed again after a crash during recursive rm.
export async function removePrivateJob(job: string, workspace: string, digest: string, signal: AbortSignal) {
  const marker = job + ".deleted";
  const staging = job + ".deleting";
  const identity = digestOf(JSON.stringify([workspace, digest]));
  signal.throwIfAborted();

  if (ownsRunner(job)) throw busy();

  if (entry(marker)) {
    if (readScenarioFile(dirname(job), marker, 64) !== identity) throw mismatch();
  } else {
    if (entry(staging)) throw mismatch();

    if (entry(job)) verifyJob(job, workspace, digest);
    writeFileSync(marker, identity, { flag: "wx", mode: 0o600, flush: true });
  }

  if (entry(job)) {
    if (entry(staging)) throw mismatch();
    verifyJob(job, workspace, digest);
    renameSync(job, staging);
  }

  if (entry(staging)) {
    if (!entry(staging)?.isDirectory()) throw mismatch();
    await rm(staging, { recursive: true });
  }
}
