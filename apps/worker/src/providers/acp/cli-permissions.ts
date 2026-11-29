import type { JsonValue } from "@canopy/domain";
import { decodeJsonObject } from "../json.ts";

function reviewedRules(value: JsonValue | undefined) {
  if (value === undefined) return [];

  if (!Array.isArray(value)) throw new Error("Expected OpenCode permission rules.");

  return value.map((entry) => {
    const rule = decodeJsonObject(entry);

    return rule["effect"] === "allow" ? { ...rule, effect: "ask" } : rule;
  });
}

/** OpenCode applies agent rules after global ones, in order. Preserve explicit denials and unrelated configuration. */
export function openCodeAsk(inline: string | undefined): string {
  try {
    const config = decodeJsonObject(inline ? Bun.JSONC.parse(inline) : {});
    const agents = decodeJsonObject(config["agents"] ?? {});
    const build = decodeJsonObject(agents["build"] ?? {});

    return JSON.stringify({
      ...config,
      agents: {
        ...agents,
        build: {
          ...build,
          permissions: [
            { action: "*", resource: "*", effect: "ask" },
            ...reviewedRules(config["permissions"]),
            ...reviewedRules(build["permissions"]),
            // With Code Mode disabled the model sees the individual native and MCP tools for review.
            { action: "execute", resource: "*", effect: "deny" },
          ],
        },
      },
    });
  } catch {
    // Parser diagnostics can include credentials embedded in the inline configuration.
    throw new Error("Ask first needs valid OpenCode 2.x JSON settings in OPENCODE_CONFIG_CONTENT.");
  }
}

export function copilotAsk(env: NodeJS.ProcessEnv, args: readonly string[]) {
  const automatic =
    /^--(?:allow-all(?:-paths|-tools|-urls)?|allow-tool|allow-url|yolo|assisted-approval|autopilot)(?:=|$)/;

  if (
    args.some(
      (arg, i) =>
        automatic.test(arg) || arg === "--mode=autopilot" || (arg === "--mode" && args[i + 1] === "autopilot"),
    )
  )
    throw new Error("Remove automatic approval arguments from the Copilot instance to use Ask first.");
  env["COPILOT_ALLOW_ALL"] = "false";
  env["COPILOT_ASSISTED_APPROVAL"] = "false";
}

export function fxAsk(args: readonly string[]): readonly string[] {
  let asks = false;

  for (const [index, arg] of args.entries()) {
    if (
      arg === "--ask" ||
      arg === "--permission-mode=ask" ||
      (arg === "--permission-mode" && args[index + 1] === "ask")
    ) {
      asks = true;
      continue;
    }

    if (/^--(?:auto|full-access|yolo|permission-mode)(?:=|$)/.test(arg))
      throw new Error("Remove automatic or full-access arguments from the fx instance to use Ask first.");
  }

  return asks ? args : [...args, "--permission-mode", "ask"];
}
