import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "../../json.ts";

const root = process.env["FIXTURE_ROOT"] ?? "";
const flags = new Map<string, string>();

for (const [i, arg] of process.argv.entries()) {
  if (process.argv[i - 1] === "-c") flags.set(arg.split("=")[0]!, arg);
}

const config = decodeJsonObject(Bun.TOML.parse([...flags.values()].join("\n")));
const catalog = jsonString(config["model_catalog_json"]);

const model = (() => {
  const { models } = decodeJsonObject(JSON.parse(readFileSync(catalog, "utf8")));

  return Array.isArray(models) ? (jsonObject(models[0])?.["slug"] ?? "") : "";
})();

const tools = {
  agent_browser: ["agent_browser_open", "agent_browser_snapshot"],
  canopy_connectors: ["ask_user", "message_delegating_bot"],
};

const probe = { id: "", url: "" };

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (id === undefined) continue;
  const method = jsonString(request["method"]);
  const params = jsonObject(request["params"]) ?? {};
  const scenario = method === "initialize" ? "" : readFileSync(join(root, "scenario"), "utf8");
  const ephemeral = params["ephemeral"] === true || params["threadId"] === probe.id;
  appendFileSync(join(root, "trace"), (ephemeral ? "probe " : "") + method + "\n");

  let result: JsonObject = {};

  if (method === "initialize") result = { userAgent: "fixture/999.0.0-preview (Linux)" };
  else if (method === "config/read") result = { config: { ...config, mcp_servers: {} } };
  else if (method === "configRequirements/read") result = { requirements: null };
  else if (method === "model/list")
    result = {
      data: [
        { model: scenario === "wrong-model" ? "unrestricted" : model, supportedReasoningEfforts: [], isDefault: true },
      ],
      nextCursor: null,
    };
  else if (method === "account/login/start") result = { type: "apiKey" };
  else if (method === "thread/start" || method === "thread/resume") {
    const threadId = jsonString(params["threadId"]) || crypto.randomUUID();
    const provider = jsonString(params["modelProvider"]);

    if (ephemeral) {
      const providers = jsonObject(jsonObject(params["config"])?.["model_providers"]);
      probe.url = jsonString(jsonObject(providers?.[provider])?.["base_url"]);
      probe.id = threadId;
    }

    result = {
      thread: { id: threadId, ephemeral, path: null },
      model,
      modelProvider: provider,
      cwd: params["cwd"] ?? "",
      instructionSources: [],
      approvalPolicy: "never",
      sandbox: { type: "readOnly", networkAccess: false },
    };
  } else if (method === "mcpServerStatus/list") {
    result = {
      data: Object.entries(tools).map(([name, names]) => ({
        name,
        runtimeStatus: "connected",
        resources: [],
        resourceTemplates: [],
        tools: Object.fromEntries(
          [...names, ...(scenario === "extra-mcp" && name === "agent_browser" ? ["agent_browser_eval"] : [])].map(
            (tool) => [tool, { name: tool }],
          ),
        ),
      })),
      nextCursor: null,
    };
  } else if (method === "turn/start") {
    if (ephemeral) {
      const response = await fetch(probe.url + "/responses", {
        method: "POST",
        body: JSON.stringify({
          model,
          tools: [
            ...Object.entries(tools).map(([name, names]) => ({
              type: "namespace",
              name: "mcp__" + name,
              tools: names.map((tool) => ({ name: tool, type: "function" })),
            })),
            ...(scenario === "extra-native" ? [{ type: "function", name: "exec_command" }] : []),
          ],
        }),
      });

      await response.text();
    }

    result = { turn: { id: crypto.randomUUID() } };
  }

  process.stdout.write(JSON.stringify({ id, result }) + "\n");
}
