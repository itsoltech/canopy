import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Schema } from "effect";

const manifest = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));

export interface RemotionProject {
  /** Folder with the project's package.json, where Remotion looks for its config and .env files. */
  readonly root: string;
  readonly cliPackage: string;
  readonly version: string;
}

export interface ScriptRuntime {
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
}

export async function findRemotionProject(entry: string): Promise<RemotionProject> {
  let root = dirname(entry);

  while (!existsSync(join(root, "package.json"))) {
    const parent = dirname(root);

    if (parent === root) throw new Error("No package.json was found above the entry file.");
    root = parent;
  }

  let cliPackage: string;

  try {
    cliPackage = createRequire(join(root, "package.json")).resolve("@remotion/cli/package.json");
  } catch {
    throw new Error("Install the project's dependencies first. @remotion/cli was not found in this project.");
  }

  const { version } = Schema.decodeUnknownSync(manifest)(await Bun.file(cliPackage).text());

  return { root, cliPackage, version };
}

/** Node or Bun from PATH, otherwise the Bun runtime inside this worker. */
export function scriptRuntime(): ScriptRuntime {
  const command = Bun.which("node") ?? Bun.which("bun");

  return command ? { command, env: {} } : { command: process.execPath, env: { BUN_BE_BUN: "1" } };
}
