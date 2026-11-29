import { Database } from "bun:sqlite";
import { lstatSync } from "node:fs";
import { join, relative } from "node:path";
import { isAcpUpdate } from "@canopy/domain/acp-agent-versions";
import { RegistryError } from "./manifest.ts";
import { originalRelease, readRelease, type InstalledRelease } from "./receipts.ts";

interface Activation {
  version: string;
  source: string;
  launch_hash: string;
}

function databasePath(origin: InstalledRelease) {
  const path = join(origin.root, "activations.sqlite");
  const file = lstatSync(path, { throwIfNoEntry: false });

  if (file && !file.isFile()) throw new RegistryError("The local ACP update record is invalid.");

  return { path, exists: Boolean(file) };
}

function revalidate(release: InstalledRelease) {
  const { root, agentId, version, platform, source } = release;
  const found = readRelease(root, agentId, version, platform, source);

  if (
    !found ||
    found.executablePath !== release.executablePath ||
    (release.launchHash && found.launchHash !== release.launchHash)
  )
    throw new RegistryError("The local ACP installation changed during the update. Refresh Agent CLIs and retry.");

  return found;
}

function current(db: Database, origin: InstalledRelease) {
  if (!db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='acp_activations'").get()) return origin;
  const key = relative(origin.root, origin.executablePath);

  const row = db
    .query<Activation, [string]>("SELECT version, source, launch_hash FROM acp_activations WHERE original = ?")
    .get(key);

  if (!row) return origin;
  const target = readRelease(origin.root, origin.agentId, row.version, origin.platform, row.source);

  if (
    !target ||
    !isAcpUpdate(origin.agentId, origin.version, target.version) ||
    target.launchHash !== row.launch_hash ||
    (origin.launchHash && origin.launchHash !== row.launch_hash)
  )
    throw new RegistryError("The active ACP installation is incomplete. Install the agent again on this worker.");

  return target;
}

export function activeRelease(origin: InstalledRelease) {
  const file = databasePath(origin);

  if (!file.exists) return origin;
  // Open the existing file read-write so SQLite can recover a journal left by a process that stopped mid-commit.
  using db = new Database(file.path, { readwrite: true });
  db.exec("PRAGMA busy_timeout = 2000");

  return current(db, origin);
}

type ManagedAcp = Pick<InstalledRelease, "agentId" | "version" | "executablePath">;

export function managedAcpProfile(
  dataDir: string,
  executablePath: string,
): ManagedAcp | { problem: string } | undefined {
  const origin = originalRelease(dataDir, executablePath);

  if (!origin) return undefined;

  try {
    const active = activeRelease(origin);

    return { agentId: active.agentId, version: active.version, executablePath: active.executablePath };
  } catch {
    return {
      problem:
        "Could not verify the active ACP installation. Restore its files on this worker or add a new agent instance for the intended release.",
    };
  }
}

export function inspectManagedAcp(dataDir: string, executablePath: string) {
  const selected = managedAcpProfile(dataDir, executablePath);

  return selected && "version" in selected ? selected : undefined;
}

export function refuseDowngrade(current: InstalledRelease, requested: string) {
  if (current.version !== requested && !isAcpUpdate(current.agentId, current.version, requested))
    throw new RegistryError(
      "A newer or incompatible ACP version is already active. Refresh Agent CLIs before updating.",
    );
}

export function activate(origin: InstalledRelease, target: InstalledRelease, defaults: string, signal: AbortSignal) {
  if (origin.root !== target.root || origin.agentId !== target.agentId || origin.platform !== target.platform)
    throw new RegistryError("The ACP update does not match this installation.");
  const file = databasePath(origin);
  using db = new Database(file.path, { create: true, strict: true });
  db.exec("PRAGMA busy_timeout = 2000");
  db.exec("PRAGMA synchronous = FULL");
  // A transaction compares and publishes in one operation across all worker processes sharing this data directory.
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS acp_activations(
      original TEXT PRIMARY KEY, version TEXT NOT NULL, source TEXT NOT NULL, launch_hash TEXT NOT NULL
    ) STRICT`);
    signal.throwIfAborted();
    const active = current(db, revalidate(origin));

    if (active.version === target.version) return;
    refuseDowngrade(active, target.version);

    if ((active.launchHash && active.launchHash !== defaults) || revalidate(target).launchHash !== defaults)
      throw incompatibleLaunch();

    db.query(`INSERT INTO acp_activations (original, version, source, launch_hash) VALUES (?, ?, ?, ?)
      ON CONFLICT(original) DO UPDATE SET version=excluded.version, source=excluded.source, launch_hash=excluded.launch_hash`).run(
      relative(origin.root, origin.executablePath),
      target.version,
      target.source,
      defaults,
    );
  }).immediate();
}

export function incompatibleLaunch() {
  return new RegistryError(
    "This ACP release changes its launch arguments or environment. To use this release, add a new agent instance from the catalog and switch the thread to it.",
  );
}
