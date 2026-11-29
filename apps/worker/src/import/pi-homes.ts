import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";

function profilePath(name: string | undefined): string[] {
  const selected = name?.trim();

  if (
    !selected ||
    selected === "default" ||
    !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(selected) ||
    selected.endsWith(".") ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(selected)
  )
    return [];

  return ["profiles", selected];
}

/** Roots used by Pi 1.7 and Oh My Pi 19.3. Both accept a separate, flat session directory. */
export function piImportHomes(
  home: string,
  env: Readonly<NodeJS.ProcessEnv>,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
) {
  const paths = platform === "win32" ? win32 : posix;

  const expandPiPath = (value: string) => {
    if (value === "~") return home;

    if (value.startsWith("~/") || (platform === "win32" && value.startsWith("~\\")))
      return paths.join(home, value.slice(2));

    if (value.startsWith("file://")) {
      try {
        return fileURLToPath(value, { windows: platform === "win32" });
      } catch {
        return paths.resolve(value);
      }
    }

    const drive =
      platform === "win32" && !value.includes("\\") && /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(value);

    if (drive && drive[1]) return paths.join(`${drive[1].toUpperCase()}:\\`, drive[2] ?? "");

    return paths.resolve(value);
  };

  const override = env["PI_CODING_AGENT_DIR"];
  const pi = override ? expandPiPath(override) : paths.join(home, ".pi", "agent");
  const ompBase = paths.join(home, env["PI_CONFIG_DIR"] || ".omp");
  const profile = profilePath(env["OMP_PROFILE"] ?? env["PI_PROFILE"]);
  const defaultOmp = paths.join(ompBase, ...profile, "agent");
  // An explicit default OMP_PROFILE can override a named PI_PROFILE inherited from an omp subprocess.
  const inherited = profilePath(env["PI_PROFILE"]);
  const inheritedAgent = inherited.length > 0 && override === paths.join(ompBase, ...inherited, "agent");
  const omp = override && !profile.length && !inheritedAgent ? paths.resolve(override) : defaultOmp;

  const xdgData = env["XDG_DATA_HOME"];

  const xdg =
    xdgData && omp === defaultOmp && (platform === "linux" || platform === "darwin")
      ? paths.join(xdgData, "omp", ...profile)
      : undefined;

  const sessions = env["PI_CODING_AGENT_SESSION_DIR"];

  return {
    pi,
    "oh-my-pi": omp,
    piSessions: sessions ? expandPiPath(sessions) : paths.join(pi, "sessions"),
    ompSessions: sessions ? paths.resolve(sessions) : paths.join(xdg && exists(xdg) ? xdg : omp, "sessions"),
  };
}
