import type { ThreadSpec } from "@canopy/contracts";
import { SHELL_INPUT_TIMEOUT_MS, type ToolJsonSpec } from "@canopy/domain";
import { Schema } from "effect";

export const THREAD_SHELL = "thread_shell";

const args = Schema.Struct({
  command: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64 * 1024)),
  reset: Schema.optionalKey(Schema.Boolean),
  timeout_ms: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: SHELL_INPUT_TIMEOUT_MS }))),
});

export const decodeShellCommand = Schema.decodeUnknownOption(Schema.fromJsonString(args), {
  onExcessProperty: "error",
});

export const threadShellTool = {
  name: THREAD_SHELL,
  description:
    "Run one foreground command directly in this thread’s persistent " +
    (process.platform === "win32" ? "PowerShell" : "user shell (bash, zsh or sh)") +
    ". Starts in the workspace without user profiles. Later commands share the directory, variables and functions across turns. After losing a session use reset with a directory check before doing more work. The shell closes after 15 minutes idle, a change of permissions or a timeout (default 30 seconds, maximum 120). Use native tools for interactive input, background work, secrets and requests for additional permissions. Never retry an action the user denied through another tool.",
  inputSchema: Schema.toJsonSchemaDocument(args, { onExcessProperty: "error" }).schema,
} satisfies ToolJsonSpec;

// Only the worker adds this catalog flag. The thread default is independent of the current turn's mode.
export type ThreadShellSpec = ThreadSpec & { readonly enableThreadShell?: boolean; readonly enableSshShell?: boolean };
