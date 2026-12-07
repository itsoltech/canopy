import { isAbsolute } from "node:path";
import { AcpError } from "./event-stream.ts";
import type {
  ConfigOption,
  Content,
  InitializeResult,
  McpServer,
  SelectValue,
  WireObject,
  WireValue,
} from "./types.ts";
import { isText, list, object, string } from "./wire.ts";

export function sessionParams(cwd: string, servers: McpServer[], info: InitializeResult): WireObject {
  const caps = info.agentCapabilities;

  if (!caps?.sessionCapabilities?.resume) throw new AcpError("The ACP agent does not support sessions");

  if (!isAbsolute(cwd)) throw new AcpError("ACP v2 requires an absolute session working directory");

  const mcpServers = servers.map((server) => {
    if ("type" in server) {
      if (!caps.mcpCapabilities?.http) throw new AcpError("The ACP agent does not support HTTP MCP servers");

      return server;
    }

    if (!caps.mcpCapabilities?.stdio) throw new AcpError("The ACP agent does not support stdio MCP servers");

    if (!isAbsolute(server.command)) throw new AcpError("ACP v2 requires an absolute MCP server executable");

    return { ...server, type: "stdio" };
  });

  return { cwd, mcpServers };
}

function selectValue(row: WireObject): SelectValue {
  return {
    ...row,
    value: string(row["value"], "select option value"),
    name: string(row["name"], "select option name"),
    ...(isText(row["description"]) && { description: row["description"] }),
  };
}

function configOption(value: WireValue): ConfigOption[] {
  const row = object(value, "config option");
  const type = row["type"];

  if (type !== "boolean" && type !== "select") return [];

  const base = {
    ...row,
    id: string(row["configId"], "configId"),
    name: string(row["name"], "config option name"),
    ...(isText(row["category"]) && { category: row["category"] }),
  };

  const selected = row["currentValue"];

  if (type === "boolean") {
    if (selected !== true && selected !== false) throw new AcpError("Invalid ACP boolean config option");

    return [{ ...base, type, currentValue: selected }];
  }

  const options = list(row["options"], "select options").map((item) => {
    const choice = object(item, "select option");

    if (choice["groupId"] === undefined) return selectValue(choice);

    return {
      ...choice,
      group: string(choice["groupId"], "groupId"),
      name: string(choice["name"], "group name"),
      options: list(choice["options"], "group options").map((option) => selectValue(object(option, "select option"))),
    };
  });

  return [{ ...base, type, options, currentValue: string(selected, "currentValue") }];
}

export function checkV2Prompt(prompt: Content[], info: InitializeResult | undefined, canRestore: boolean): void {
  if (info?.protocolVersion !== 2) return;

  if (!canRestore) throw new AcpError("The ACP agent does not support sessions");
  const capabilities = info.agentCapabilities?.promptCapabilities;

  for (const { type } of prompt) {
    const capability = type === "resource" ? "embeddedContext" : type;

    if (capability !== "text" && capability !== "resource_link" && !capabilities?.[capability])
      throw new AcpError(`The ACP agent does not support ${type} prompt content`);
  }
}

export function configOptions(options: WireValue | undefined): ConfigOption[] {
  return list(options, "configOptions").flatMap(configOption);
}
