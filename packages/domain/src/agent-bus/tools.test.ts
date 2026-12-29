import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus } from "@canopy/contracts";
import { Result } from "effect";
import type { JsonObject } from "../json.ts";
import { agentBusToolSpecs } from "./tool-specs.ts";
import { AGENT_BUS_TOOLS, decodeAgentBusCall, type AgentBusArgs } from "./tools.ts";
import { agentBusToolsFor } from "./policy.ts";
import { modelViewOf } from "./model.ts";
import { timelineViewOf } from "./timeline.ts";

const THREAD = "0196f0c1-0000-7000-8000-000000000000";

function failure(name: string, args: JsonObject): string {
  return failureOf(name, JSON.stringify(args));
}

function failureOf(name: string, argumentsJson: string): string {
  const result = decodeAgentBusCall(name, argumentsJson);

  if (Result.isSuccess(result)) throw new Error(`expected failure for ${name}`);

  return result.failure;
}

describe("agent bus tool specs", () => {
  const specs = agentBusToolSpecs();

  test("one spec per model-facing tool, every input is a closed object schema", () => {
    expect(specs.map((s) => s.name).sort()).toEqual(
      Object.keys(AGENT_BUS_TOOLS)
        .filter((name) => name !== "import_image_reply")
        .sort(),
    );

    for (const spec of specs) {
      expect(spec.inputSchema["type"]).toBe("object");
      expect(spec.inputSchema["additionalProperties"]).toBe(false);
      expect(spec.description.length).toBeGreaterThan(10);
    }
  });

  test("constraints reach the provider schema", () => {
    const wait = specs.find((s) => s.name === "wait_threads")!.inputSchema as {
      properties: Record<string, JsonObject>;
      required: string[];
    };

    expect(wait.required).toEqual(["thread_ids"]);
    expect(wait.properties["thread_ids"]).toMatchObject({ type: "array", minItems: 1, maxItems: 20 });
    expect(wait.properties["timeout_seconds"]).toMatchObject({ type: "integer", minimum: 1, maximum: 300 });
    expect(wait.properties["until"]).toMatchObject({ enum: ["any", "all"] });
    const spawn = specs.find((s) => s.name === "spawn_thread")!.inputSchema;
    expect(spawn["properties"]).not.toHaveProperty("permission_mode");
    const start = specs.find((s) => s.name === "start_thread")!.inputSchema;
    expect(start["required"]).toEqual(["title", "prompt"]);
    expect(start["properties"]).toHaveProperty("permission_mode");
    expect(start["properties"]).not.toHaveProperty("fork");
    const send = specs.find((s) => s.name === "send_message")!;
    expect(send.description).toContain("identify the concrete action the recipient must take before you finish");
    expect(send.description).toContain("Do not send progress reports");
  });

  test("the settings guide describes moved destinations and preserves the verified client inputs", () => {
    const spec = specs.find(({ name }) => name === "find_canopy_settings")!;
    expect(spec.inputSchema["required"]).toEqual(["query"]);
    expect(spec.inputSchema["properties"]).toMatchObject({
      client: { enum: ["web", "desktop", "ios", "android"] },
      client_version: { type: "string" },
    });
    expect(spec.description).toContain("A moved_destination gives the web or desktop path and href outside Settings");
    expect(spec.description).toContain("search_suggestions for Settings sections and destination_suggestions");
    expect(spec.description).toContain("exact published app version");
  });
});

describe("tool sets per level", () => {
  test("main thread gets everything; side threads cannot spawn, control or answer for others", () => {
    expect(agentBusToolsFor(0)).not.toContain("message_delegating_bot");
    expect(agentBusToolsFor(1, true)).toContain("message_delegating_bot");
    expect([...agentBusToolsFor(0, true, true, true)].sort() as string[]).toEqual(Object.keys(AGENT_BUS_TOOLS).sort());

    for (const depth of [0, 1]) {
      expect(agentBusToolsFor(depth)).not.toContain("switch_worktree");
      expect(agentBusToolsFor(depth, false, true)).toContain("switch_worktree");
      expect(agentBusToolsFor(depth, true, true)).not.toContain("propose_plugin");
      expect(agentBusToolsFor(depth, false, false, true)).toContain("propose_plugin");
    }

    expect(agentBusToolsFor(1).sort()).toEqual([
      "ask_user",
      "cancel_pr_watch",
      "cancel_schedule",
      "cancel_watchdog",
      "create_watchdog",
      "find_canopy_settings",
      "get_answers",
      "get_background_task",
      "get_thread",
      "import_image_reply",
      "link_pull_request",
      "list_agents",
      "list_background_tasks",
      "list_pr_watches",
      "list_project_secrets",
      "list_schedules",
      "list_threads",
      "list_watchdogs",
      "read_provider_history",
      "read_thread",
      "render_html",
      "render_visual",
      "request_secret",
      "schedule_recurring",
      "schedule_wakeup",
      "send_message",
      "show_images",
      "show_model",
      "show_timeline",
      "show_video",
      "stop_background_task",
      "update_tasks",
      "wait_threads",
      "watch_pr_checks",
    ]);
    expect(agentBusToolSpecs(agentBusToolsFor(1)).map((s) => s.name)).not.toContain("spawn_thread");
    expect(agentBusToolSpecs().map((s) => s.name)).not.toContain("import_image_reply");
  });
});

test.each([
  { toolName: "show_model", viewOf: modelViewOf, path: "./part.obj", invalid: { zoom: 20 } },
  { toolName: "show_timeline", viewOf: timelineViewOf, path: "./out/main.creative.json", invalid: { end: 1 } },
])(
  "replayed $toolName requests require valid arguments and a successful top-level receipt",
  ({ toolName, viewOf, path, invalid }) => {
    const call = { toolName, argumentsJson: JSON.stringify({ path }), resultJson: '{"updated":true}' };
    const item = create(ItemSchema, { status: ItemStatus.COMPLETED, content: { case: "agentBusCall", value: call } });
    expect(viewOf(item)).toEqual({ path });
    expect(viewOf({ ...item, parentItemId: "nested" })).toBeUndefined();
    expect(viewOf({ ...item, status: ItemStatus.FAILED })).toBeUndefined();

    for (const change of [
      { isError: true },
      { toolName: "update_tasks" },
      { resultJson: "{}" },
      { resultJson: '{"updated":"true"}' },
      { argumentsJson: JSON.stringify({ path: path.slice(1) }) },
      { argumentsJson: JSON.stringify({ path, ...invalid }) },
      { argumentsJson: JSON.stringify({ path, thread_id: "other" }) },
    ]) {
      const changed = create(ItemSchema, {
        status: ItemStatus.COMPLETED,
        content: { case: "agentBusCall", value: { ...call, ...change } },
      });

      expect(viewOf(changed)).toBeUndefined();
    }
  },
);

describe("decodeAgentBusCall", () => {
  test("timeline previews reject unsafe paths, revisions and invalid global frame ranges", () => {
    const path = "./out/main.creative.json";

    for (const invalid of ["main.creative.json", "./../main.creative.json", "./.git/main.creative.json", "./main.json"])
      expect(failure("show_timeline", { path: invalid })).toContain("exact ./ path");

    for (const revision of ["a".repeat(31), "A".repeat(32), "../" + "0".repeat(29)])
      expect(failure("show_timeline", { path, revision })).toContain("revision");

    for (const frame of [-1, 0.25, Number.MAX_SAFE_INTEGER + 1])
      expect(failure("show_timeline", { path, frame })).toContain("frame");

    expect(failure("show_timeline", { path, frame: 0, end: Number.MAX_SAFE_INTEGER + 1 })).toContain("end");
    expect(failure("show_timeline", { path, end: 2 })).toContain("greater than frame");
    expect(failure("show_timeline", { path, frame: 2, end: 2 })).toContain("greater than frame");
    expect(failure("show_timeline", { path, frame: 3, end: 2 })).toContain("greater than frame");
  });

  test("model previews accept only bounded measurements and exact paths in the current workspace", () => {
    const path = "./part.stl";
    const check = { axis: "x", label: "Bore", x: 0, y: 1, z: 2, expected: 6 };

    for (const invalid of ["part.stl", "/tmp/part.obj", "./../part.stl", "./.git/part.3mf", "./part.zip"])
      expect(failure("show_model", { path: invalid })).toContain("exact ./ path");

    expect(failure("show_model", { path, thread_id: THREAD })).toContain("excess property");
    expect(failure("show_model", { path, expected: { x: 1, extra: 2 } })).toContain("excess property");
    expect(failureOf("show_model", '{"path":"./part.obj","expected":{"z":1e309}}')).toContain("finite");
    expect(failure("show_model", { path, tolerance: -1 })).toContain("tolerance");
    expect(failure("show_model", { path, azimuth: -361 })).toContain("azimuth");
    expect(failure("show_model", { path, elevation: 91 })).toContain("elevation");
    expect(failure("show_model", { path, zoom: 0.24 })).toContain("zoom");
    const scene = "./walk.glb";
    expect(failure("show_model", { path: scene, animation: { speed: 0 } })).toContain("speed");
    expect(failure("show_model", { path: scene, animation: { time: -1 } })).toContain("time");
    expect(failure("show_model", { path: scene, animation: { url: "remote" } })).toContain("excess property");
    expect(failure("show_model", { path: scene, hidden: Array(65).fill("hand") })).toContain("hidden");
    expect(failure("show_model", { path: scene, intensity: 4 })).toContain("intensity");
    expect(failure("show_model", { path, caption: "a".repeat(161) })).toContain("caption");
    expect(failure("show_model", { path, checks: [{ ...check, label: "x".repeat(49) }] })).toContain("label");
    expect(failure("show_model", { path, checks: Array.from({ length: 7 }, () => check) })).toContain("checks");
  });

  test("switch_worktree accepts one destination, with an optional bounded continuation", () => {
    for (const args of [
      { branch: "feat/über" },
      { workspace_id: THREAD, branch: "fix/misplaced", continuation: "Finish the fix." },
      { branch: "alternate", continuation: "Implement the other approach here." },
      { path: "/work/space with spaces" },
      { path: "C:\\worktrees\\alternate", continuation: "Run the tests." },
      { path: "\\\\computer\\share\\tree" },
    ]) {
      const result = decodeAgentBusCall("switch_worktree", JSON.stringify(args));
      expect(Result.isSuccess(result) && result.success).toEqual({ tool: "switch_worktree", args });
    }

    expect(failure("switch_worktree", { workspace_id: THREAD, branch: "alt" })).toContain("continuation");
    expect(failure("switch_worktree", {})).toContain("exactly one");
    expect(failure("switch_worktree", { branch: "alt", path: "/work" })).toContain("exactly one");
    expect(failure("switch_worktree", { continuation: "Continue" })).toContain("exactly one");
    expect(failure("switch_worktree", { branch: " " })).toContain("branch");
    expect(failure("switch_worktree", { path: "../alternate" })).toContain("path");
    expect(failure("switch_worktree", { branch: "alt", continuation: " " })).toContain("continuation");
    expect(failure("switch_worktree", { branch: "alt", continuation: "x".repeat(100_001) })).toContain("continuation");
    expect(failure("switch_worktree", { path: "/work", thread_id: THREAD })).toContain("excess property");
  });

  test("valid calls decode to typed arguments", () => {
    const spawn = decodeAgentBusCall(
      "spawn_thread",
      JSON.stringify({ title: "Review", prompt: "Review the diff", fork: true }),
    );

    expect(Result.isSuccess(spawn) && spawn.success).toEqual({
      tool: "spawn_thread",
      args: { title: "Review", prompt: "Review the diff", fork: true },
    });
    const list = decodeAgentBusCall("list_agents", "");
    expect(Result.isSuccess(list) && list.success).toEqual({ tool: "list_agents", args: {} });
    const placement = { project: "Canopy", worker: THREAD };
    const discovery = decodeAgentBusCall("list_agents", JSON.stringify(placement));
    expect(Result.isSuccess(discovery) && discovery.success).toEqual({ tool: "list_agents", args: placement });

    const args: AgentBusArgs["start_thread"] = {
      ...placement,
      workspace: "/repos/Canopy test",
      workspace_mode: "new_worktree",
      base_ref: "dev",
      title: "Review",
      prompt: "Review the diff",
    };

    const start = decodeAgentBusCall("start_thread", JSON.stringify(args));
    expect(Result.isSuccess(start) && start.success).toEqual({ tool: "start_thread", args });
  });

  test("rejects unknown tools, invalid JSON, unknown properties and out-of-range values", () => {
    expect(failure("request_secret", { project_secret: "bad-name" })).toContain("project_secret");
    expect(failure("request_secret", { project_secret: "KEY", label: "Mixed modes" })).toContain("use project_secret");
    expect(failure("request_secret", { label: "Manual secret" })).toContain("description");
    expect(failure("message_delegating_bot", { text: "  " })).toContain("text");
    expect(failure("message_delegating_bot", { text: "Update", bot_id: THREAD })).toContain("excess property");
    expect(failure("message_delegating_bot", { text: "Update", attachment_paths: [""] })).toContain("attachment_paths");
    expect(failure("spawn_agent", {})).toContain("unknown agent bus tool");
    expect(failureOf("get_thread", "{oops")).toContain("not valid JSON");
    expect(failure("get_thread", { thread_id: THREAD, extra: 1 })).toContain("excess property");
    expect(failure("get_thread", { thread_id: "not-a-uuid" })).toContain("thread_id");
    expect(failure("wait_threads", { thread_ids: [THREAD], timeout_seconds: 999 })).toContain("timeout_seconds");
    expect(failure("wait_threads", { thread_ids: [] })).toContain("thread_ids");
    expect(failure("send_message", { thread_id: THREAD, prompt: "x", delivery: "now" })).toContain("delivery");
    expect(failure("spawn_thread", { title: "", prompt: "x" })).toContain("title");
    expect(failure("spawn_thread", { title: "t", prompt: "x", interactions: "robot" })).toContain("interactions");
    expect(failure("start_thread", { title: "t", prompt: "x", workspace_mode: "inherit_parent" })).toContain(
      "workspace_mode",
    );
    expect(failure("start_thread", { title: "t", prompt: "x", fork: true })).toContain("excess property");
    expect(failure("answer_interaction", { request_id: THREAD, response: "maybe" })).toContain("response");
    expect(failure("schedule_wakeup", { prompt: "x", delay_seconds: 10 })).toContain("delay_seconds");
    expect(failure("find_canopy_settings", { query: "Projects", client: "windows" })).toContain("client");
    expect(failure("watch_pr_checks", { pull_request: "#1", notify_on: ["sometimes"] })).toContain("notify_on");
    expect(failure("watch_pr_checks", { pull_request: "#1", timeout_minutes: 2000 })).toContain("timeout_minutes");
    expect(failure("link_pull_request", { pull_request: "" })).toContain("pull_request");
  });
});
