import { equals, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { HttpError } from "#lib/shared/http.ts";

export interface SettingsNotice {
  readonly tone: "info" | "error";
  readonly text: string;
}

/** Reload after a failed write and retry a version conflict once. */
export function settingsConflictHandler(reload: () => Promise<void>, show: (notice: SettingsNotice) => void) {
  return async <D extends DescMessage>(
    cause: unknown,
    attempt: number,
    section: () => MessageShape<D>,
    before: MessageShape<D>,
    schema: D,
    silent = false,
  ): Promise<boolean> => {
    const conflict = cause instanceof HttpError && cause.status === 409;

    try {
      await reload();
    } catch {
      // The stream or the next write catches up.
    }

    if (conflict && attempt === 0) {
      if (!silent && !equals(schema, section(), before))
        show({
          tone: "info",
          text: "These settings were just changed on another device. Your change was applied on top.",
        });

      return true;
    }

    if (!silent)
      show({
        tone: "error",
        text: `Could not save the change: ${cause instanceof Error ? cause.message : "unknown error"}`,
      });

    return false;
  };
}
