import { objectOf, objectsOf, parseObject, str, type JsonObject } from "@canopy/domain/json";

/** Exercise the MCP bridge and report the ACP session's actual directory and quoted history. */
export async function worktreePrompt(blocks: string[], server: JsonObject | undefined, cwd: string) {
  const request = blocks.find((block) => block.startsWith("Canopy thread instructions:"));
  const args = request?.match(/\nMOVE_WORKTREE (.+)$/m)?.[1];

  if (args && server) {
    const headers = Object.fromEntries(objectsOf(server["headers"]).map((h) => [str(h["name"]), str(h["value"])]));

    const response = await fetch(str(server["url"]), {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "switch_worktree", arguments: parseObject(args) },
      }),
    });

    const result = parseObject(await response.text());

    if (!response.ok || !result["result"] || objectOf(result["result"])["isError"])
      throw new Error("Canopy switch_worktree failed");

    return "Prepared the change";
  }

  if (request?.includes("CHECK_WORKTREE")) {
    const history = blocks.find((block) => block.startsWith("Historical Canopy conversation."));

    return JSON.stringify({ cwd, history: history?.includes("source task 9381") ?? false });
  }

  return undefined;
}
