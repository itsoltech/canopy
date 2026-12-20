import { expect, test } from "bun:test";
import { tempDir } from "@canopy/testing";
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pruneUpdateCache } from "../src/update-retention.ts";

const now = Date.now();
const stale = new Date(now - 2 * 24 * 60 * 60 * 1000);
const version = "0.16.0-nightly.57";

function fixture(platform: "darwin" | "win32") {
  const cacheBase = realpathSync(tempDir("canopy-updater-"));
  const root = join(cacheBase, "canopy-updater");
  const userData = join(cacheBase, "profile");
  const updates = join(userData, "updates");
  const prune = () => pruneUpdateCache({ cacheBase, userData, platform, version, now });

  return { root, updates, prune };
}

function file(directory: string, name: string, content = "fixture") {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, name);
  writeFileSync(path, content);
  utimesSync(path, stale, stale);

  return path;
}

function stage(slot: string, fileName: string) {
  const folder = join(slot, "pending");
  file(folder, "update-info.json", JSON.stringify({ fileName, sha512: "fixture" }));
  file(folder, "current.blockmap");

  return file(folder, fileName);
}

test("macOS frees stale private recovery archives, keeping shared updates staged for other profiles", async () => {
  const { root, updates, prune } = fixture("darwin");
  const base = file(root, "update.zip");
  const map = file(root, "current.blockmap");
  const selected = stage(root, "Canopy-0.16.0-beta.3-darwin-arm64.zip");
  const replacement = join(root, "replacement");
  const installed = stage(replacement, "Canopy-0.16.0-nightly.57-darwin-arm64.zip");
  const oldBase = file(replacement, "update.zip");
  utimesSync(join(replacement, "pending"), stale, stale);
  const recovery = join(updates, randomUUID());
  file(recovery, "update.zip");
  stage(recovery, "Canopy-0.11.0-nightly.38-darwin-x64.zip");
  file(join(recovery, "replacement", "pending"), "current.blockmap");
  file(join(recovery, "replacement", "pending"), "temp-Canopy-0.11.0-nightly.14-darwin-x64.zip");
  utimesSync(recovery, stale, stale);
  const recent = stage(join(updates, randomUUID()), "Canopy-0.16.0-nightly.58-darwin-arm64.zip");
  const unknown = file(join(updates, "manual-backup"), "update.zip");

  await prune();
  expect(existsSync(installed)).toBe(true);
  expect(existsSync(oldBase)).toBe(true);
  expect(existsSync(recovery)).toBe(false);

  for (const path of [base, map, selected, recent, unknown, join(root, "pending", "update-info.json")])
    expect(existsSync(path)).toBe(true);

  expect(await prune()).toBe(0);
});

test("Windows keeps shared staged updates, rollback, installer and active downloads while expiring orphaned files", async () => {
  const { root, prune } = fixture("win32");
  const base = file(root, "installer.exe");
  const rollback = file(join(root, "rollback"), "installer.exe");
  const staged = stage(root, "Canopy-0.16.0-nightly.36-windows-x64.exe");
  const backup = file(join(root, "pending"), "Canopy-0.16.0-nightly.36-windows-x64.exe.bak");
  utimesSync(join(root, "pending"), stale, stale);
  const abandoned = join(root, "replacement", "pending");
  const obsolete = file(abandoned, "Canopy-0.16.0-nightly.36-windows-x64.exe");
  utimesSync(abandoned, stale, stale);
  const slot = join(root, "replacement-2");
  const original = stage(slot, "Canopy-0.16.0-nightly.57-windows-x64.exe");
  const downloading = join(slot, "pending", "temp-Canopy-0.16.0-nightly.59-windows-x64.exe");
  writeFileSync(downloading, "partial");
  utimesSync(join(slot, "pending"), stale, stale);
  await prune();
  expect(existsSync(obsolete)).toBe(false);

  for (const path of [base, rollback, backup, staged, original, downloading]) expect(existsSync(path)).toBe(true);
});

test("cache cleanup ignores links, malformed manifests and foreign files inside an old recovery slot", async () => {
  const { root, updates, prune } = fixture("darwin");
  const name = "Canopy-0.10.0-darwin-x64.zip";
  const outside = join(updates, "backup");
  const external = stage(outside, name);
  const archive = file(outside, "update.zip");
  const other = file(outside, name);
  const linked = join(updates, randomUUID());
  utimesSync(outside, stale, stale);
  symlinkSync(outside, linked, "junction");
  mkdirSync(root);
  symlinkSync(outside, join(root, "replacement"), "junction");
  symlinkSync(outside, join(root, "pending"), "junction");
  const corrupt = join(updates, randomUUID());
  const preserved = stage(corrupt, name);
  file(join(corrupt, "pending"), "update-info.json", JSON.stringify({ fileName: "../update.zip", sha512: "fixture" }));
  utimesSync(corrupt, stale, stale);

  const recovery = join(updates, randomUUID());
  const abandoned = file(join(recovery, "pending"), "1-temp-" + name);
  const unrelated = file(join(recovery, "pending"), "tax.zip");
  const hardlink = join(recovery, "pending", name);
  linkSync(other, hardlink);
  utimesSync(recovery, stale, stale);

  await prune();
  expect(existsSync(abandoned)).toBe(false);

  for (const path of [archive, linked, external, other, preserved, unrelated, hardlink])
    expect(existsSync(path)).toBe(true);
});

test("restart finishes a private macOS recovery cleanup interrupted after unlinking its staged ZIP", async () => {
  const { updates, prune } = fixture("darwin");
  const recovery = join(updates, randomUUID());
  file(recovery, "update.zip");
  const pending = join(recovery, "pending");
  file(pending, "current.blockmap");
  file(
    pending,
    "update-info.json",
    JSON.stringify({ fileName: "Canopy-0.11.0-nightly.14-darwin-x64.zip", sha512: "fixture" }),
  );
  utimesSync(recovery, stale, stale);
  await prune();
  expect(existsSync(recovery)).toBe(false);
});
