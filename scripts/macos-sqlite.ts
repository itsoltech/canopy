import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MacSqliteAsset } from "../apps/gateway/src/sqlite-native-asset.ts";
import type { PackageNotice } from "./open-source-licenses.ts";

const version = "3.54.1";
const archiveUrl = "https://www.sqlite.org/2026/sqlite-autoconf-3540100.tar.gz";
const archiveSha3 = "b6ced585c750916b1052667239a12c25a7ff34e7f06e1e6e01ecb0427657d9c4";
const cache = resolve(import.meta.dir, "../.tmp/release-native/sqlite");
const flags = ["-O2", "-dynamiclib", "-DSQLITE_ENABLE_FTS5", "-DSQLITE_ENABLE_COLUMN_METADATA"];

type MacTarget = "darwin-arm64" | "darwin-x64";

export function isMacSqliteTarget(target: string): target is MacTarget {
  return target === "darwin-arm64" || target === "darwin-x64";
}

export const sqliteNotice: PackageNotice = { name: "SQLite", version, license: "Public domain", files: [] };

export function macSqlitePlugin(asset: MacSqliteAsset): Bun.BunPlugin {
  const contents =
    asset.kind === "embedded"
      ? `import path from ${JSON.stringify(asset.path)} with { type: "file" };
export const bundledSqlite = { kind: "embedded", path };`
      : `export const bundledSqlite = ${JSON.stringify(asset)};`;

  return {
    name: "canopy-embedded-sqlite",
    setup(builder) {
      builder.onLoad({ filter: /[/\\]gateway[/\\]src[/\\]sqlite-native-asset\.ts$/ }, () => ({
        loader: "js",
        contents,
      }));
    },
  };
}

export async function buildMacSqlite(target: MacTarget): Promise<string> {
  const arch = target === "darwin-arm64" ? "arm64" : "x86_64";

  const compiler =
    process.platform === "darwin"
      ? ["cc", "-arch", arch, "-mmacosx-version-min=13.0"]
      : ["zig", "cc", "-target", `${arch === "arm64" ? "aarch64" : arch}-macos.13.0`];

  const key = createHash("sha256")
    .update(JSON.stringify([archiveSha3, compiler, flags]))
    .digest("hex")
    .slice(0, 16);

  const library = join(cache, `${target}-${key}.dylib`);

  if (existsSync(library)) return library;
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, "build-"));

  try {
    const response = await fetch(archiveUrl, { signal: AbortSignal.timeout(60_000) });

    if (!response.ok) throw new Error(`SQLite source download failed (HTTP ${response.status})`);
    const bytes = await response.arrayBuffer();

    if (createHash("sha3-256").update(new Uint8Array(bytes)).digest("hex") !== archiveSha3)
      throw new Error("SQLite source archive checksum mismatch");
    const files = await new Bun.Archive(bytes).files();
    const source = files.get("sqlite-autoconf-3540100/sqlite3.c");

    if (!source) throw new Error("SQLite source archive is missing sqlite3.c");
    await Bun.write(join(staging, "sqlite3.c"), source);
    const output = join(staging, "libcanopy-sqlite.dylib");
    const build = Bun.spawn([...compiler, ...flags, "-o", output, "sqlite3.c"], { cwd: staging, stderr: "inherit" });

    if ((await build.exited) !== 0) throw new Error(`Could not build SQLite ${version} for ${target}`);
    renameSync(output, library);

    return library;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const target = process.argv[2] ?? `${process.platform}-${process.arch}`;

  if (!isMacSqliteTarget(target)) throw new Error(`Unsupported SQLite target: ${target}`);
  console.log(await buildMacSqlite(target));
}
