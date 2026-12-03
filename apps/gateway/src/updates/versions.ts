import { compareVersions } from "@canopy/updater";

export const updateBusyState = (state: string | undefined) =>
  ["queued", "preparing", "waiting_idle", "downloading", "restarting", "reconnecting"].includes(state ?? "");

/** A worker version above the gateway's (unknown or unparsable versions are not "ahead"). */
export function versionAhead(version: string, current: string): boolean {
  try {
    return !!version && compareVersions(version, current) > 0;
  } catch {
    // Versions that cannot be compared provide no evidence of an upgrade.
    return false;
  }
}
