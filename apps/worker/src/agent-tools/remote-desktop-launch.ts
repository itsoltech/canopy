import { statSync } from "node:fs";
import { validateRemoteDesktopCall } from "@canopy/domain/remote-desktop-tools";

/** Match Agent Desktop 1.3.1's Linux lookup order using the native child's environment. */
export function remoteDesktopLaunch(app: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  if (!validateRemoteDesktopCall("desktop_launch", { app })) return false;

  if (platform !== "linux") return true;
  const home = env["XDG_DATA_HOME"] || (env["HOME"] && `${env["HOME"]}/.local/share`);
  const system = env["XDG_DATA_DIRS"] || "/usr/local/share:/usr/share";
  const entry = app.endsWith(".desktop") ? app : `${app}.desktop`;

  try {
    // The native resolver checks IDs before PATH, then validates the desktop entry
    // without falling back to an executable if the entry is hidden or invalid.
    for (const root of [home, ...system.split(":")]) {
      if (!root?.startsWith("/")) continue;

      if (statSync(`${root}/applications/${entry}`, { throwIfNoEntry: false })?.isFile()) return true;
    }

    // Keep symlink/.. components intact like Rust PathBuf::join. Ignore relative
    // directories and check the original identifier, including any .desktop suffix.
    for (const dir of (env["PATH"] ?? "").split(":")) {
      if (!dir.startsWith("/")) continue;
      const file = statSync(`${dir}/${app}`, { throwIfNoEntry: false });

      if (file?.isFile() && (file.mode & 0o111) !== 0) return false;
    }

    // The only remaining native lookup requires one exact desktop Name match.
    return true;
  } catch {
    return false;
  }
}
