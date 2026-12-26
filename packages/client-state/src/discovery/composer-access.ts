import { Provider } from "@canopy/contracts";

export type PermissionDisplayMode = "ASK" | "READ_ONLY" | "ACCEPT_EDITS" | "FULL_ACCESS" | "FULL_AUTO" | "UNKNOWN";

export function fileAccess(
  mode: PermissionDisplayMode,
  provider: Provider,
  os: string | undefined,
  acpFullAccessConfirmation: string,
  savedFullAutoDescription: string,
) {
  switch (mode) {
    case "ASK":
      if (provider === Provider.ACP) return "The agent’s settings decide when it asks for approval.";

      if (provider === Provider.CODEX)
        return "Codex can run read-only commands. It asks for permission to write files or go beyond the sandbox.";

      if (provider === Provider.GROK)
        return "Grok can run some commands without asking. Other commands and edits need approval.";

      return "The agent can read files. It asks before editing files or running commands.";
    case "ACCEPT_EDITS":
      return provider === Provider.CODEX
        ? "Codex can edit files and run commands in the workspace. It asks before going beyond the sandbox."
        : "The agent can edit workspace files without asking. Other changes and commands may need approval.";
    case "READ_ONLY":
      return provider === Provider.CODEX
        ? "Codex can read files and run commands in a read-only sandbox."
        : "The agent can read files. This mode blocks its file edits and shell commands.";
    case "FULL_AUTO":
      if (provider === Provider.CLAUDE && os === "win32")
        return `Claude can edit workspace files without asking. ${savedFullAutoDescription}`;

      return "The agent can edit workspace files and run commands in a sandbox without asking.";
    case "FULL_ACCESS":
      return provider === Provider.ACP
        ? acpFullAccessConfirmation
        : "The agent can read and change any file the worker can access. It can run commands and use the network without asking.";
    case "UNKNOWN":
      return "Canopy can’t verify this turn’s permissions. Queue the message to use the next turn’s permissions.";
  }
}

export function toolAccess(mode: PermissionDisplayMode) {
  switch (mode) {
    case "ASK":
    case "ACCEPT_EDITS":
      return "The agent can use read-only tools on connected accounts. Other account actions and automation need approval.";
    case "READ_ONLY":
      return "Canopy allows only read-only tools on connected accounts and blocks automation.";
    case "FULL_AUTO":
    case "FULL_ACCESS":
      return "The agent can use granted account tools and automation on this worker without asking.";
    case "UNKNOWN":
      return "";
  }
}
