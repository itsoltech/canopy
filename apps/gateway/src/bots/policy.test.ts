import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { bots, Provider } from "@canopy/contracts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { proposedBot } from "./creation.ts";
import { approvalPrompt, needsApproval, nextHop, nextReplyHop, PLATFORM_TOOLS, statusPhrase } from "./policy.ts";
import { DEFAULT_BUS_LIMITS } from "@canopy/domain";
import { remoteUrl } from "./store.ts";

describe("bot capability policy", () => {
  test("only remote read-only MCP tools bypass approval; unknown tools are never local capabilities", () => {
    const remote = { name: "search", description: "", parameters: {}, source: "mcp" as const };
    expect(needsApproval(remote, "safe")).toBe(true);
    expect(needsApproval({ ...remote, readOnly: true }, "safe")).toBe(false);
    expect(needsApproval({ ...remote, readOnly: true, dangerous: true }, "safe")).toBe(true);
    expect(needsApproval({ ...remote, readOnly: true }, "always")).toBe(true);
    expect(PLATFORM_TOOLS.some((t) => /shell|exec|browser|patch/.test(t.name))).toBe(false);
    expect(
      PLATFORM_TOOLS.filter((t) => /file/.test(t.name))
        .map((t) => t.name)
        .sort(),
    ).toEqual(["delete_file", "download_file", "list_files", "read_file", "write_file"]);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "archive_thread")!,
        "safe",
      ),
    ).toBe(true);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "ask_user")!,
        "safe",
      ),
    ).toBe(true);
    // Full auto keeps the protected platform actions and questions behind owner approval.
    expect(needsApproval({ ...remote, dangerous: true }, "full_auto")).toBe(false);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "archive_thread")!,
        "full_auto",
      ),
    ).toBe(true);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "ask_user")!,
        "full_auto",
      ),
    ).toBe(true);
    // Escalating to full auto from another policy still asks.
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "update_self")!,
        "safe",
        { approval_policy: "full_auto" },
      ),
    ).toBe(true);
    // Full access bypasses protected platform actions and direct Slack posts, while keeping ask_user questions.
    expect(needsApproval({ ...remote, dangerous: true }, "full_access")).toBe(false);
    expect(needsApproval({ ...remote, remoteName: SLACK_POST_ACTION }, "full_auto")).toBe(true);
    expect(needsApproval({ ...remote, remoteName: SLACK_POST_ACTION }, "full_access")).toBe(false);

    for (const name of ["archive_thread", "delete_thread", "create_bot", "set_canopy_preference"]) {
      expect(
        needsApproval(
          PLATFORM_TOOLS.find((t) => t.name === name)!,
          "full_access",
        ),
      ).toBe(false);
    }

    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "update_self")!,
        "full_access",
        { model: "gpt-6.1-sol" },
      ),
    ).toBe(false);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "update_settings")!,
        "full_access",
        { thread_defaults: { permissionMode: "PERMISSION_MODE_ASK" } },
      ),
    ).toBe(false);
    expect(
      needsApproval(
        PLATFORM_TOOLS.find((t) => t.name === "ask_user")!,
        "full_access",
      ),
    ).toBe(true);
  });
  test("create_bot never selects or inherits full_access", () => {
    const parent = create(bots.BotConfigurationSchema, {
      name: "Parent",
      shape: "round",
      color: "#22aaff",
      provider: Provider.CODEX,
      providerInstance: "native",
      model: "gpt-6.1-sol",
      approvalPolicy: "full_access",
    });

    expect(proposedBot({ name: "Child" }, parent).approvalPolicy).toBe("safe");
    expect(proposedBot({ name: "Auto child", approval_policy: "full_auto" }, parent).approvalPolicy).toBe("full_auto");
    expect(() => proposedBot({ name: "Escalated", approval_policy: "full_access" }, parent)).toThrow(
      "approval_policy must be safe, always or full_auto",
    );
  });
  test("human-readable status never exposes raw MCP or function names", () => {
    expect(
      statusPhrase({
        name: "mcp_abcd",
        source: "mcp",
        description: "",
        parameters: {},
        remoteName: "notion_search",
        serverName: "Notion",
      }),
    ).toBe("Searching Notion");
    expect(
      statusPhrase({
        name: "mcp_abcd",
        source: "mcp",
        description: "",
        parameters: {},
        remoteName: "fetch_page",
        serverName: "Notion",
      }),
    ).toBe("Checking Notion");
    expect(
      statusPhrase(
        PLATFORM_TOOLS.find((t) => t.name === "start_thread")!,
        { project_name: "CRM" },
      ),
    ).toBe("Starting a thread in CRM");
  });
  test("message counters keep increasing beyond the former conversation limit", () => {
    expect(nextHop(0)).toBe(1);
    expect(nextHop(7)).toBe(8);

    expect(nextHop(8)).toBe(9);
    expect(nextHop(100)).toBe(101);
    expect(nextReplyHop(DEFAULT_BUS_LIMITS.maxHops - 2)).toBe(DEFAULT_BUS_LIMITS.maxHops);
    expect(() => nextReplyHop(DEFAULT_BUS_LIMITS.maxHops - 1)).toThrow("Send a new message to continue.");
    expect(() => nextHop(DEFAULT_BUS_LIMITS.maxHops)).toThrow("Send a new message to continue.");

    for (const hops of [-1, NaN, 0.5]) expect(() => nextHop(hops)).toThrow();
  });
  test("approval cards identify the destination and proposed change without raw JSON or credentials", () => {
    const prompt = approvalPrompt(
      PLATFORM_TOOLS.find((t) => t.name === "set_thread_model")!,
      { thread_id: "destination", model: "chosen-model", effort: "high", token: "do-not-show" },
      "Updating settings for CRM",
    );

    expect(prompt).toContain("CRM");
    expect(prompt).toContain("Thread id: destination");
    expect(prompt).toContain("Model: chosen-model");
    expect(prompt).not.toContain("do-not-show");
    expect(prompt).not.toContain('{"');
  });
  test("MCP registry cannot launch local transports or put secrets in URLs", () => {
    expect(remoteUrl("https://example.com/mcp")).toBe("https://example.com/mcp");

    for (const url of [
      "stdio:node",
      "file:///etc/passwd",
      "https://user:secret@example.com",
      "https://example.com?token=secret",
    ])
      expect(() => remoteUrl(url)).toThrow();
  });
});
