import { readlinkSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "./shell-env.ts";

interface MacContext {
  readonly home: string;
  readonly platform?: NodeJS.Platform;
  readonly env?: Env;
}

/** The macOS installer switches current, while the public launcher keeps pointing through it. */
export function macCodexSelection(path: string, resolved: string, ctx: MacContext) {
  if (ctx.platform !== "darwin" || path !== join(ctx.home, ".local/bin/codex")) return;
  const root = join(ctx.env?.["CODEX_HOME"] || join(ctx.home, ".codex"), "packages/standalone");
  const current = join(root, "current");
  const releases = join(root, "releases") + "/";

  if (!resolved.startsWith(releases)) return;

  const match = /^(\d+\.\d+\.\d+-(?:aarch64|x86_64)-apple-darwin)\/(bin\/codex|codex)$/.exec(
    resolved.slice(releases.length),
  );

  if (!match) return;

  try {
    const target = readlinkSync(current);

    if (target !== join(releases, match[1]!) || readlinkSync(path) !== join(current, match[2]!)) return;

    return { path: current, target };
  } catch {
    return;
  }
}

/** Ignore inherited installer options and keep an update from changing shell startup files. */
export function codexInstallerEnv(env: Record<string, string>, home: string, powershell: boolean) {
  const clean = Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^CODEX_(?:INSTALL|NON_INTERACTIVE$|UPDATE_FROM_RELEASE$|RELEASE$)/i.test(key),
    ),
  );

  clean["CODEX_NON_INTERACTIVE"] = "1";

  if (!powershell) {
    clean["HOME"] = home;
    clean["PATH"] = [join(home, ".local/bin"), clean["PATH"]].filter(Boolean).join(":");
  }

  return clean;
}
