import { dirname, join, relative } from "node:path";
import type { CliProbe, DiscoveredCli } from "./discovery.ts";

function miseData(probe: CliProbe) {
  const data = probe.env?.["XDG_DATA_HOME"] || join(probe.home, ".local/share");

  return probe.env?.["MISE_DATA_DIR"] || join(data, "mise");
}

/** Omarchy's account wrapper runs the first executable on PATH outside its own bin directories. */
export async function omarchyMise(
  cli: Pick<DiscoveredCli, "spec" | "path" | "resolvedPath" | "version">,
  probe: CliProbe,
) {
  const name = cli.spec.name;
  const path = probe.env?.["PATH"];

  if (probe.platform !== "linux" || !path || !cli.version || (name !== "claude" && name !== "codex")) return;
  const wrapper = join(probe.home, ".local/state/omarchy/agent-accounts/bin", name);

  if (cli.path !== wrapper || cli.resolvedPath !== wrapper) return;
  const script = probe.head?.(wrapper)?.trimEnd();

  if (script !== `#!/bin/bash\nexec omarchy-agent-account-exec ${name} "$@"`) return;
  const dirs = path.split(":").filter((dir) => !join(dir, name).includes("/omarchy/agent-accounts/bin/"));
  const target = Bun.which(name, { PATH: dirs.join(":"), cwd: probe.home });

  if (!target) return;
  const data = miseData(probe);
  const active = await probe.miseWhich?.(name);
  const shim = target === join(data, "shims", name);
  const selected = shim ? active : probe.realpath(target);

  if (!selected) return;
  const [owner, version, ...rest] = relative(join(data, "installs"), selected).split("/");

  if (owner !== name && !(name === "claude" && owner === "claude-code")) return;

  if (version !== cli.version || ![name, "bin/" + name].includes(rest.join("/"))) return;

  if (shim) {
    const mise = probe.which("mise");

    if (!mise || probe.realpath(target) !== probe.realpath(mise)) return;
  } else {
    const root = join(data, "installs", owner);
    const matches = [version, "global", "latest"].some((part) => target === join(root, part, ...rest));

    if (!matches) return;
  }

  // A worker can inherit an older mise version on PATH after a restart.
  return { owner, target, active: !!active && probe.realpath(active) === selected };
}

export function sameOmarchyInstall(before: DiscoveredCli, after: DiscoveredCli) {
  return Boolean(after.omarchyTarget && after.miseGlobal && before.path === after.path && before.owner === after.owner);
}

/** A login shell can put the old version itself ahead of the shims. Stage only that entry for verification. */
export async function omarchySearchPath(before: DiscoveredCli, probe: CliProbe) {
  const path = probe.env?.["PATH"];
  const previous = before.omarchyTarget;

  if (!previous || !path || !before.owner) return;
  const root = join(miseData(probe), "installs", before.owner);
  const old = join(root, before.version);

  if (!previous.startsWith(old + "/")) return;
  const active = await probe.miseWhich?.(before.spec.name);

  if (!active || active === previous) return;
  const version = relative(root, active).split("/")[0];

  if (
    !version ||
    !/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version) ||
    active !== join(root, version, relative(old, previous)) ||
    Bun.which(before.spec.name, { PATH: dirname(active) }) !== active
  )
    return;
  const dirs = path.split(":");
  const index = dirs.findIndex((dir) => dir && join(dir, before.spec.name) === previous);

  if (index < 0) return;
  dirs[index] = dirname(active);

  return { path, next: dirs.join(":") };
}
