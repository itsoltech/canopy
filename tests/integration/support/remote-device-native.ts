/** Native CLI and stdio MCP stand-in for two independent device hosts. Each launcher has its own directory. */
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { objectOf, objectsOf, parseJson, parseObject, str } from "@canopy/domain/json";

const dir = dirname(process.argv[1]!);
const argv = process.argv.slice(2);
const write = (value: JsonValue) => process.stdout.write(`${JSON.stringify(value)}\n`);
const devices = () => objectsOf(parseJson(readFileSync(join(dir, "devices.json"), "utf8")));

async function mcp() {
  for await (const line of createInterface({ input: process.stdin })) {
    const rpc = parseObject(line);
    const id = rpc["id"];

    if (id === undefined) continue;
    const reply = (result: JsonObject) => write({ jsonrpc: "2.0", id, result });
    const params = objectOf(rpc["params"]);

    if (rpc["method"] === "initialize") {
      reply({
        protocolVersion: str(params["protocolVersion"]),
        capabilities: { tools: {} },
        serverInfo: { name: "agent-device", version: "0.21.37" },
      });
    } else if (rpc["method"] === "tools/list") {
      reply({
        tools: ["snapshot", "click", "batch", "install", "open", "screenshot"].map((name) => ({
          name,
          inputSchema: { type: "object", additionalProperties: true },
        })),
      });
    } else if (rpc["method"] === "tools/call") {
      const name = str(params["name"]);
      const args = objectOf(params["arguments"]);
      const binary = name === "install" ? join(str(args["appPath"]), "Demo") : undefined;

      const observed = {
        name,
        args,
        pid: process.pid,
        ...(binary && {
          sha256: createHash("sha256").update(readFileSync(binary)).digest("hex"),
          executable: (statSync(binary).mode & 0o100) !== 0,
        }),
      };

      let result = name === "snapshot" ? "@e1 Continue" : "OK";

      if (name === "open") result = JSON.stringify({ app: str(args["app"]), foreground: true });

      if (name === "screenshot") {
        const path = str(args["path"]);
        writeFileSync(path, readFileSync(join(dir, "frame.png")));
        result = JSON.stringify({ path });
      }

      appendFileSync(join(dir, "calls.jsonl"), `${JSON.stringify(observed)}\n`);
      reply({ content: [{ type: "text", text: result }] });
    }
  }
}

if (argv.includes("--version")) console.log("agent-device 0.21.37");
else if (argv.includes("mcp")) await mcp();
else if (argv.includes("doctor"))
  write({ success: true, data: { status: "pass", checks: [{ id: "device", status: "pass", summary: "Ready" }] } });
else if (argv.includes("devices")) write({ success: true, data: { devices: devices() } });
else if (argv.includes("capabilities")) {
  const selector = argv.includes("--udid") ? "--udid" : "--serial";
  const device = devices().find((d) => d["id"] === argv[argv.indexOf(selector) + 1]);

  if (!device) throw new Error("No such native device");
  write({ success: true, data: { device, availableCommands: ["install", "screenshot"] } });
} else if (argv.includes("screenshot")) {
  writeFileSync(argv.at(-1)!, readFileSync(join(dir, "frame.png")));
  write({ success: true, data: { width: 1, height: 1 } });
} else if (argv.includes("type")) {
  const args = {
    session: argv[argv.indexOf("--session") + 1],
    udid: argv[argv.indexOf("--udid") + 1],
    text: argv.at(-1),
  };

  // Typing changes the display. An unchanged screenshot does not produce a new preview frame.
  writeFileSync(
    join(dir, "frame.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC",
      "base64",
    ),
  );
  appendFileSync(join(dir, "calls.jsonl"), `${JSON.stringify({ name: "type", args })}\n`);
  write({ success: true, data: {} });
} else if (argv.at(-2) === "session" && argv.at(-1) === "list") write({ success: true, data: { sessions: [] } });
else if (argv.at(-2) === "daemon" && argv.at(-1) === "status") write({ success: true, data: { state: "stopped" } });
else throw new Error("Unexpected native device command");
