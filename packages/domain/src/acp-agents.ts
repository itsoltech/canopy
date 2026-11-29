export const ACP_REGISTRY_LIST_TIMEOUT_MS = 30_000;
export const ACP_REGISTRY_INSTALL_TIMEOUT_MS = 600_000;

export interface AcpAgentPreset {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  /** IDs the worker can resolve when installing this preset. */
  readonly registryIds: readonly string[];
  readonly help?: string;
}

/** Starting commands for installed CLIs. Instances store their own copy of the command and arguments. */
export const ACP_AGENT_PRESETS: readonly AcpAgentPreset[] = [
  { id: "opencode", name: "OpenCode", command: "opencode", args: ["acp"] },
  { id: "github-copilot-cli", name: "GitHub Copilot CLI", command: "copilot", args: ["--acp", "--stdio"] },
  { id: "cursor", name: "Cursor", command: "cursor-agent", args: ["acp"] },
  { id: "mistral-vibe", name: "Mistral Vibe", command: "vibe-acp", args: [] },
  { id: "qwen-code", name: "Qwen Code", command: "qwen", args: ["--acp"] },
  {
    id: "pi",
    name: "Pi",
    command: "openma-pi-acp",
    args: [],
    help: "Canopy installs Pi and the OpenMA bridge together. Pi’s built-in tools can edit files and run commands without asking.",
  },
  {
    id: "oh-my-pi",
    name: "Oh My Pi",
    command: "omp",
    args: ["acp"],
    help: "In Ask first, Oh My Pi can edit files without a prompt. Its always-ask mode can block writes before Canopy receives a request.",
  },
  { id: "vercel-fx", name: "Vercel fx", command: "fx", args: ["acp"] },
  { id: "gemini", name: "Gemini CLI", command: "gemini", args: ["--acp"] },
  { id: "cline", name: "Cline", command: "cline", args: ["--acp"] },
  { id: "kilo", name: "Kilo", command: "kilo", args: ["acp"] },
  { id: "kiro", name: "Kiro CLI", command: "kiro-cli", args: ["acp"] },
  { id: "kimi-code", name: "Kimi Code", command: "kimi", args: ["acp"] },
  { id: "goose", name: "goose", command: "goose", args: ["acp"] },
  { id: "factory-droid", name: "Factory Droid", command: "droid", args: ["exec", "--output-format", "acp-daemon"] },
].map((preset) => ({ ...preset, registryIds: [preset.id] }));

/** Match the saved PATH command and literal arguments. The worker verifies the installation before updating it. */
export function acpPresetForCommand(command: string, args: readonly string[]): AcpAgentPreset | undefined {
  return ACP_AGENT_PRESETS.find(
    (preset) =>
      preset.command === command &&
      preset.args.length === args.length &&
      preset.args.every((argument, index) => argument === args[index]),
  );
}

interface AcpAgentBrand {
  readonly mark: string;
  readonly name: string;
}

// These IDs share artwork. Keep their original registry IDs for installs, receipts and updates.
const registryBrands = new Map<string, AcpAgentBrand>([
  ["opencode-v2", { mark: "opencode", name: "OpenCode" }],
  ["github-copilot", { mark: "github-copilot-cli", name: "GitHub Copilot" }],
  ["pi-acp", { mark: "pi", name: "Pi" }],
  ["kimi", { mark: "kimi-code", name: "Kimi CLI" }],
]);

export function acpAgentBrand(agentId: string | undefined): AcpAgentBrand | undefined {
  if (!agentId) return undefined;

  const preset = ACP_AGENT_PRESETS.find(({ id }) => id === agentId);

  return preset ? { mark: preset.id, name: preset.name } : registryBrands.get(agentId);
}
