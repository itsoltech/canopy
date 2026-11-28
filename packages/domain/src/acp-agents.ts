export const ACP_REGISTRY_LIST_TIMEOUT_MS = 30_000;
export const ACP_REGISTRY_INSTALL_TIMEOUT_MS = 600_000;

/** Starting commands for installed CLIs. Instances store their own copy of the command and arguments. */
export const ACP_AGENT_PRESETS = [
  { id: "opencode", name: "OpenCode", command: "opencode", args: ["acp"] },
  { id: "github-copilot-cli", name: "GitHub Copilot CLI", command: "copilot", args: ["--acp", "--stdio"] },
  { id: "cursor", name: "Cursor", command: "cursor-agent", args: ["acp"] },
  { id: "mistral-vibe", name: "Mistral Vibe", command: "vibe-acp", args: [] },
  { id: "qwen-code", name: "Qwen Code", command: "qwen", args: ["--acp"] },
] as const;
