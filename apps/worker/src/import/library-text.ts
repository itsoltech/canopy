import { isUtf8 } from "node:buffer";
import { ENVIRONMENT_BEGIN, ENVIRONMENT_END, ENVIRONMENT_CONTENT_BYTES } from "@canopy/domain/agent-environment";
import { ConfinementError, readRange, sourceStat, type SourceFile } from "./read.ts";

/** UTF-8 alone also accepts BOM-less UTF-16 ASCII and binary with NULs. */
export function maskableText(raw: Buffer): boolean {
  return isUtf8(raw) && !raw.some((byte) => (byte < 32 && ![9, 10, 13].includes(byte)) || byte === 127);
}

/** Read the same confined bytes for the instruction preview and import, including eligibility checks. */
export function readInstructionFile(file: SourceFile) {
  try {
    const raw = readRange(file, 0, ENVIRONMENT_CONTENT_BYTES + 1);
    const bytes = raw.length;

    if (bytes > ENVIRONMENT_CONTENT_BYTES)
      return {
        bytes: sourceStat(file).size,
        text: "",
        reason: "The file is longer than 24 KiB, the limit for Canopy instructions.",
      };

    if (!maskableText(raw))
      return { bytes, text: "", reason: "Canopy can only check UTF-8 instruction files for secrets." };
    const text = raw.toString("utf8");
    let reason = "";

    if (!text.trim()) reason = "The file is empty.";
    else if (text.includes(ENVIRONMENT_BEGIN) || text.includes(ENVIRONMENT_END))
      reason = "The file contains markers for instructions already managed by Canopy.";

    return { bytes, text, reason };
  } catch (error) {
    if (error instanceof ConfinementError) return undefined;
    throw error;
  }
}
