/** Deterministic, duration-balanced file lists; each shard goes through the same temp-directory gate. */
import { resolve } from "node:path";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import recorded from "./test-timings.json";
import type { JsonObject, JsonValue } from "@canopy/domain";

const root = resolve(import.meta.dir, "..");
export const shardCount = 12;

export function isExcludedCiTest(file: string): boolean {
  return /[._]live[._](test|spec)\.[cm]?[jt]sx?$/.test(file) || file.startsWith("scripts/bench/");
}

export function testFiles(cwd = root): string[] {
  const tracked = Bun.spawnSync(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd });

  if (tracked.exitCode !== 0) throw new Error("Could not discover test files");

  return [...new Set(tracked.stdout.toString().split("\0"))]
    .filter((file) => /[._](test|spec)\.[cm]?[jt]sx?$/.test(file) && !isExcludedCiTest(file))
    .sort();
}

function partition(files: string[]) {
  const timings = new Map<string, number>(Object.entries(recorded.files));
  const shards: { files: string[]; ms: number }[] = Array.from({ length: shardCount }, () => ({ files: [], ms: 0 }));

  // Longest first, lexical ties, then the least loaded shard (index breaks ties).
  for (const file of files.toSorted(
    (a, b) => (timings.get(b) ?? 1000) - (timings.get(a) ?? 1000) || a.localeCompare(b),
  )) {
    const target = shards.toSorted((a, b) => a.ms - b.ms)[0]!;
    target.files.push(file);
    target.ms += timings.get(file) ?? 1000;
  }

  return shards;
}

export function checkedShards() {
  const files = testFiles();
  const shards = partition(files);
  const assigned = shards.flatMap((shard) => shard.files).sort();

  if (files.length === 0 || shards.some((shard) => shard.files.length === 0)) throw new Error("Empty test shard");

  if (assigned.length !== files.length || assigned.some((file, index) => file !== files[index]))
    throw new Error("Test shards must cover every discovered test file exactly once");

  return shards;
}

function readReports(directory: string) {
  const reports = readdirSync(directory).filter((file) => /^timings-\d+\.json$/.test(file));

  if (reports.length !== shardCount) throw new Error(`Expected ${shardCount} timing reports, got ${reports.length}`);

  const timings = new Map<string, number>();

  for (const report of reports) {
    const data: JsonValue = JSON.parse(readFileSync(resolve(directory, report), "utf8"));

    if (!jsonObject(data) || data["version"] !== 1 || !jsonObject(data["files"]))
      throw new Error(`Invalid report ${report}`);

    for (const [file, duration] of Object.entries(data["files"])) {
      if (timings.has(file)) throw new Error(`Duplicate test file ${file} in shard reports`);
      const milliseconds = Number(duration);

      if (milliseconds !== duration || !Number.isSafeInteger(milliseconds) || milliseconds < 0)
        throw new Error(`Invalid duration for ${file} in ${report}`);
      timings.set(file, milliseconds);
    }
  }

  return { count: reports.length, timings };
}

/** Compare reports from actual runs too, so a missing shard or ignored file cannot turn the gate green. */
function verifyReports(directory: string): Map<string, number> {
  const { count, timings } = readReports(directory);
  const expected = testFiles();

  if (timings.size !== expected.length || expected.some((file) => !timings.has(file)))
    throw new Error("Shard reports must contain every test file exactly once");

  console.log(`Verified ${expected.length} test files executed exactly once across ${count} shards`);

  return timings;
}

function refreshTimings(directories: string[]) {
  if (directories.length === 0) throw new Error("--refresh-timings requires at least one report directory");
  const reports = directories.map((directory) => readReports(directory).timings);
  const expected = testFiles();
  const expectedSet = new Set(expected);
  let ignored = 0;

  for (const report of reports) {
    for (const file of report.keys()) {
      if (!expectedSet.has(file)) ignored += 1;
    }
  }

  const entries: [string, number][] = [];
  const missing: string[] = [];

  for (const file of expected) {
    const samples = reports
      .flatMap((report) => {
        const duration = report.get(file);

        return duration === undefined ? [] : [duration];
      })
      .sort((left, right) => left - right);

    if (samples.length === 0) {
      missing.push(file);
      continue;
    }

    const lower = samples[Math.floor((samples.length - 1) / 2)]!;
    const upper = samples[Math.floor(samples.length / 2)]!;
    entries.push([file, Math.round(lower + (upper - lower) / 2)]);
  }

  const files = Object.fromEntries(entries);
  writeFileSync(resolve(import.meta.dir, "test-timings.json"), `${JSON.stringify({ version: 1, files }, null, 2)}\n`);

  if (ignored > 0) console.log(`Ignored ${ignored} report entries for excluded or removed test files`);

  if (missing.length > 0)
    console.warn(`Warning: ${missing.length} discovered test files were missing from the timing reports`);
}

function jsonObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

if (import.meta.main) {
  const shards = checkedShards();
  const selection = process.argv[2];

  for (const [index, shard] of shards.entries())
    console.log(
      `Shard ${index + 1}/${shardCount}: ${shard.files.length} files, recorded ${(shard.ms / 1000).toFixed(1)}s`,
    );

  if (selection === "--verify-reports") {
    const directory = process.argv[3];

    if (!directory) throw new Error("--verify-reports requires a directory");

    verifyReports(directory);
  } else if (selection === "--refresh-timings") {
    refreshTimings(process.argv.slice(3));
  } else if (selection === "--check") {
    const timings = new Map<string, number>(Object.entries(recorded.files));
    const missing = shards.flatMap((shard) => shard.files).filter((file) => !timings.has(file)).length;
    console.log(`Missing from test-timings.json: ${missing}`);
  } else {
    const shard = shards[Number(selection) - 1];

    if (!shard || !/^[1-9]\d*$/.test(selection ?? ""))
      throw new Error(`Usage: bun scripts/test-shards.ts <1..${shardCount}|--check> [bun test arguments]`);

    console.log(shard.files.join("\n"));

    const child = Bun.spawn(
      [process.execPath, "run", "check:tmp", ...shard.files.map((file) => `./${file}`), ...process.argv.slice(3)],
      { cwd: root, stdio: ["inherit", "inherit", "inherit"] },
    );

    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));

    process.exit(await child.exited);
  }
}
