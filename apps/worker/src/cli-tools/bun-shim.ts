import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { relativeFile } from "../acp-registry/manifest.ts";
import type { ClassifyContext, ManagedSpec } from "./managers.ts";

const manifest = z.object({ name: z.string(), bin: z.record(z.string(), z.string()) });

function smallFile(path: string) {
  const file = lstatSync(path);

  if (file.isFile() && file.size <= 64 * 1024) return readFileSync(path);

  return undefined;
}

/** Bun's Windows BinLinkingShim v5 stores a UTF-16LE path followed by a quote, NUL and optional interpreter. */
function shimTarget(bin: string, data: Buffer) {
  if (data.length < 8 || data.length % 2) return;
  const flags = data.readUInt16LE(data.length - 2);

  // The high 12 bits identify v5. The low bits describe the interpreter and path.
  if ((flags & 0xfff0) !== 0xab30) return;
  let length = data.length - 6;

  if (flags & 4) {
    if (data.length < 16) return;
    length = data.readUInt32LE(data.length - 10);
    const args = data.readUInt32LE(data.length - 6);

    if (length + 4 + args + 10 !== data.length) return;
    const interpreter = data.toString("utf16le", length + 4, data.length - 10);

    if (interpreter !== (flags & 2 ? "node " : "bun ") || !(flags & 1)) return;
  } else if (flags & 3) return;

  if (!length || length % 2 || data.readUInt32LE(length) !== 0x22) return;
  const target = data.toString("utf16le", 0, length).replaceAll("\\", "/");

  if (target.includes("\0") || isAbsolute(target) !== Boolean(flags & 8)) return;

  // Relative targets start one directory above the shim's bin directory.
  return resolve(dirname(bin), target);
}

export function bunDirectories(ctx: ClassifyContext) {
  const root = ctx.env?.["BUN_INSTALL"] || join(ctx.home, ".bun");

  return {
    bin: ctx.env?.["BUN_INSTALL_BIN"] || join(root, "bin"),
    global: ctx.env?.["BUN_INSTALL_GLOBAL_DIR"] || join(root, "install", "global"),
  };
}

/** The .exe is a launcher, so realpath alone cannot identify its package. */
export function windowsBunShim(spec: ManagedSpec, path: string, resolved: string, ctx: ClassifyContext) {
  if (ctx.platform !== "win32" || !spec.npm) return false;
  const { bin, global } = bunDirectories(ctx);

  if (
    !isAbsolute(bin) ||
    !isAbsolute(global) ||
    relative(join(bin, spec.name + ".exe"), path) ||
    relative(path, resolved)
  )
    return false;

  try {
    const launcher = smallFile(path);

    if (!launcher || launcher.toString("ascii", 0, 2) !== "MZ" || !launcher.includes("Bun failed to remap this bin"))
      return false;
    const data = smallFile(join(bin, spec.name + ".bunx"));
    const target = data && shimTarget(bin, data);

    if (!target) return false;
    const root = join(global, "node_modules", spec.npm);
    const json = smallFile(join(root, "package.json"));

    if (!json) return false;
    const pkg = manifest.parse(JSON.parse(json.toString("utf8")));
    const entry = relativeFile(pkg.bin[spec.name] ?? "");

    if (pkg.name !== spec.npm || !entry || relative(join(root, entry), target)) return false;
    const expected = join(realpathSync(global), "node_modules", spec.npm, entry);

    return !relative(expected, realpathSync(target)) && lstatSync(target).isFile();
  } catch {
    return false;
  }
}
