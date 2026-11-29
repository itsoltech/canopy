import { basename, dirname, join } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { downloadBytes, openDownload } from "../acp-registry/download.ts";
import type { NativeAcpTool } from "./acp-native.ts";
import type { CliProbe } from "./discovery.ts";

function releaseDate(tag: string) {
  const parts = /^(\d{4})\.(0[1-9]|1[0-2])\.(0[1-9]|[12]\d|3[01])-[0-9a-f]{7,40}$/.exec(tag);

  if (parts) return `${parts[1]}.${Number(parts[2])}.${Number(parts[3])}`;

  return undefined;
}

/** The official installer identifies the same dated release in its destination and its archive URL. */
async function latestCursor(signal: AbortSignal) {
  const chunks: Uint8Array[] = [];

  for await (const chunk of downloadBytes(openDownload, "https://cursor.com/install", 128 * 1024, signal))
    chunks.push(chunk);
  const script = Buffer.concat(chunks).toString("utf8");
  const tag = /^FINAL_DIR="\$HOME\/\.local\/share\/cursor-agent\/versions\/([^"\s/]+)"$/m.exec(script)?.[1];
  const version = tag && releaseDate(tag);

  if (!version || !script.includes(`DOWNLOAD_URL="https://downloads.cursor.com/lab/${tag}/`))
    throw new Error("Could not read the current release from Cursor’s installer.");

  return version;
}

export function nativeCursor(exe: string, resolved: string, probe: CliProbe): NativeAcpTool | undefined {
  const version = releaseDate(basename(dirname(resolved)));

  if (
    !version ||
    exe !== join(probe.home, ".local", "bin", "cursor-agent") ||
    basename(resolved) !== "cursor-agent" ||
    dirname(dirname(resolved)) !== join(probe.home, ".local", "share", "cursor-agent", "versions")
  )
    return;

  // Cursor's installer replaces both shared launchers and can change the active host. Leave that operation to Cursor.
  return {
    version,
    method: CliInstallMethod.NATIVE,
    latest: latestCursor,
    manualCommand: "cursor-agent update",
    detail: "Run Cursor Agent’s updater on this computer.",
  };
}
