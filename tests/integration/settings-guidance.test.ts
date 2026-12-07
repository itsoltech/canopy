import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { SETTINGS_GUIDE_TOOL, type SettingsGuideArgs } from "@canopy/domain";
import { rendererSettingsNavigation } from "@canopy/domain/design/settings";
import { findCanopySettings } from "../../apps/gateway/src/settings-guide.ts";
import { botContexts } from "./fixtures/bot-probe.ts";
import { harnessBots, type HarnessBots } from "./support/harness-bots.ts";
import { setModules } from "./support/module-settings.ts";

const version = "0.90.0-nightly.5";

function lookup(client: NonNullable<SettingsGuideArgs["client"]>, query: string, clientVersion = version) {
  return findCanopySettings({ client, query, client_version: clientVersion }, version);
}

test("section evidence is scoped to a published client build and carries visibility requirements", () => {
  expect(lookup("desktop", "Desktop")).toMatchObject({
    status: "confirmed_section",
    path: ["Settings", "Desktop"],
    reference: { version, channel: "nightly" },
  });
  expect(lookup("web", "Desktop")).not.toHaveProperty("path");
  expect(lookup("ios", "Agent tools")).toMatchObject({
    status: "conditional_section",
    path: ["Settings", "Agent tools"],
    conditions: ["The connected gateway must support Agent tools."],
  });
  expect(lookup("android", "App updates")).toMatchObject({
    status: "confirmed_section",
    path: ["Settings", "App updates"],
  });
  expect(lookup("web", "Linked computers")).toMatchObject({
    status: "conditional_section",
    path: ["Settings", "Linked computers"],
    conditions: ["The connected gateway must support linked computers."],
  });
  expect(lookup("web", "Appearance", "0.6.0-beta.1")).toMatchObject({
    status: "unconfirmed",
    reason: expect.stringContaining("different client build"),
  });

  const keyword = lookup("web", "sidebar grouping");
  expect(keyword).toMatchObject({ status: "unconfirmed", search_suggestions: ["Threads"] });
  expect(keyword).not.toHaveProperty("path");
  expect(lookup("ios", "in-app alerts")["search_suggestions"]).toEqual(["Notifications"]);
  expect(lookup("desktop", "gateway updates")["search_suggestions"]).toEqual(["App updates"]);
  expect(lookup("web", "CLI updates")["search_suggestions"]).toEqual(["Workers"]);
  expect(lookup("web", "Fictional panel")).toMatchObject({ status: "unconfirmed", search_suggestions: [] });
});

test("current web and desktop builds report moved destinations and their visibility requirements", () => {
  const destinations = [
    ["Projects", ["Projects"], "/projects", "Manage projects"],
    ["Connectors", ["Connectors"], "/connectors", "Manage connector accounts"],
    ["GitHub", ["Connectors", "GitHub"], "/connectors/github", "Manage GitHub accounts"],
    ["MCP server", ["Connectors", "MCP server"], "/connectors/mcp-server", "Configure the selected gateway"],
    ["Skills", ["Skills"], "/skills", "Manage shared skills"],
  ] as const;

  for (const client of ["web", "desktop"] as const) {
    for (const [label, path, href, scope] of destinations) {
      expect(lookup(client, label)).toMatchObject({
        status: "moved_destination",
        client,
        path: [...path],
        href,
        navigation_context: "This destination is outside Settings.",
        reference: { version, channel: "nightly" },
        conditions: [`The connected gateway must support ${label}.`],
        scope: expect.stringContaining(scope),
      });
    }

    expect(lookup(client, "Agent environment")).toMatchObject({
      status: "moved_destination",
      client,
      path: ["Skills"],
      href: "/skills",
      navigation_context: "This destination is outside Settings.",
      reference: { version, channel: "nightly" },
      conditions: ["The connected gateway must support Skills."],
      scope: expect.stringContaining("Manage shared skills"),
    });
  }

  expect(lookup("desktop", "connectors → mcp SERVER")).toMatchObject({
    status: "moved_destination",
    path: ["Connectors", "MCP server"],
  });
});

test("renderer Settings navigation omits the five moved sections", () => {
  for (const client of ["web", "desktop"] as const) {
    const paths = rendererSettingsNavigation(client, ["threads", "bots"]).map(({ href }) => href);

    for (const href of [
      "/settings/projects",
      "/settings/connectors",
      "/settings/github",
      "/settings/mcp-server",
      "/settings/agent-environment",
    ])
      expect(paths).not.toContain(href);
  }
});

test("current mobile builds locate Projects, Connectors, GitHub and Agent environment in Settings", () => {
  for (const client of ["ios", "android"] as const) {
    for (const label of ["Projects", "Connectors", "GitHub", "Agent environment"]) {
      const result = lookup(client, label);
      expect(result).toMatchObject({
        status: "conditional_section",
        client,
        path: ["Settings", label],
        conditions: [
          ...(label === "Projects" ? ["The Threads module must be enabled."] : []),
          `The connected gateway must support ${label}.`,
        ],
      });
      expect(result).not.toHaveProperty("href");
    }

    const keyword = lookup(client, "MCP server");
    expect(keyword).toMatchObject({ status: "unconfirmed", search_suggestions: ["Connectors"] });
    expect(keyword).not.toHaveProperty("destination_suggestions");

    const skillsKeyword = lookup(client, "Skills");
    expect(skillsKeyword).toMatchObject({ status: "unconfirmed", search_suggestions: ["Agent environment"] });
    expect(skillsKeyword).not.toHaveProperty("destination_suggestions");
  }
});

test("moved destinations require a known build and an exact destination name", () => {
  for (const client_version of ["0.6.0-beta.1", "0.90.0-nightly.6", "0.0.0-dev", "unreleased", undefined]) {
    const result = findCanopySettings(
      { query: "MCP server", client: "web", ...(client_version && { client_version }) },
      version,
    );

    expect(result).toHaveProperty("status", "unconfirmed");
    expect(result).not.toHaveProperty("path");
    expect(result).not.toHaveProperty("href");
  }

  const keyword = lookup("web", "listener origin");
  expect(keyword).toMatchObject({
    status: "unconfirmed",
    search_suggestions: [],
    destination_suggestions: ["MCP server"],
  });
  expect(keyword).not.toHaveProperty("path");
  expect(keyword).not.toHaveProperty("href");

  expect(lookup("web", "claude.md")).toMatchObject({
    status: "unconfirmed",
    search_suggestions: [],
    destination_suggestions: ["Skills"],
  });
  expect(lookup("web", "Plugins")).toMatchObject({
    status: "confirmed_section",
    path: ["Settings", "Plugins"],
  });
});

test("Network access purpose is available independently of verified navigation", () => {
  const query = "Network access";
  const sectionPurpose = expect.stringContaining("It has no effect on outbound internet access from an agent process");

  for (const args of [
    { query },
    { query, client: "desktop" },
    { query, client_version: version },
    { query, client: "desktop", client_version: "0.6.0-beta.1" },
  ] satisfies SettingsGuideArgs[]) {
    const result = findCanopySettings(args, version);
    expect(result).toMatchObject({ status: "unconfirmed", section_purpose: sectionPurpose });
    expect(result).not.toHaveProperty("path");
  }

  expect(findCanopySettings({ query, client: "desktop", client_version: version }, version)).toMatchObject({
    status: "conditional_section",
    path: ["Settings", "Network access"],
    section_purpose: sectionPurpose,
    conditions: ["The connected gateway must support Network access."],
  });
  expect(
    findCanopySettings(
      { query: "allow agent outbound internet access to GitHub", client: "desktop", client_version: version },
      version,
    ),
  ).toMatchObject({ status: "unconfirmed", search_suggestions: [] });
});

describe.skipIf(!dockerAvailable)("Canopy Settings guidance through chat", () => {
  let f: HarnessBots;

  beforeAll(async () => {
    f = await harnessBots();
  }, 30_000);

  afterAll(async () => {
    await f?.close();
  });

  test("the thread reports uncertainty for an unidentifiable development build", async () => {
    const { gw } = f;
    const projectId = (await gw.api.createProject({ name: "Settings guidance" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/app" }))
      .workspace!.id;

    const thread = (
      await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX, title: "Settings guidance" })
    ).thread!;

    await gw.worker.createdThread(thread.id);

    const reply = await gw.worker.callTool({
      threadId: thread.id,
      tool: SETTINGS_GUIDE_TOOL,
      args: { client: "desktop", query: "Desktop", client_version: "0.0.0-dev" },
    });

    expect(reply.isError).toBe(false);
    const result = JSON.parse(reply.resultJson);
    expect(result).toMatchObject({
      status: "unconfirmed",
      reason: expect.stringContaining("does not identify a published client build"),
    });
    expect(result).not.toHaveProperty("path");

    const withoutClient = await gw.worker.callTool({
      threadId: thread.id,
      tool: SETTINGS_GUIDE_TOOL,
      args: { query: "Network access" },
    });

    expect(withoutClient.isError).toBe(false);
    const network = JSON.parse(withoutClient.resultJson);
    expect(network).toMatchObject({
      status: "unconfirmed",
      missing: ["client", "client_version"],
      section_purpose: expect.stringContaining("manages incoming connections to Canopy"),
    });
    expect(network).not.toHaveProperty("path");
  });

  test("the in-app bot can verify guidance with Web access and Threads disabled", async () => {
    await setModules(f.gw, "bots");
    const bot = await f.add(Provider.CODEX, f.workerId, "always");
    await f.gw.api.updateBot({
      botId: bot.id,
      configuration: { ...bot.configuration!, webAccess: false },
    });
    await f.send(bot.id, `PROBE_CONTEXT\nTOOL:${SETTINGS_GUIDE_TOOL}\nARGS:{"query":"Appearance"}`);

    const conversation = await f.settled(bot.id);
    const context = botContexts(join(f.dir, "bots.jsonl.context")).at(-1);
    expect(context?.names).toContain(SETTINGS_GUIDE_TOOL);
    expect(context?.names).not.toContain("get_settings");
    expect(context?.instructions).toContain("Web access is disabled.");
    expect(context?.instructions).toContain("Describe conditional sections with their visibility requirements.");
    expect(context?.instructions).toContain("Never guess a tab, control, or link.");
    expect(conversation.approvals).toHaveLength(0);

    const reply = JSON.parse(conversation.messages.at(-1)!.text.replace(/^TOOL_RESULT:/, ""));
    const result = JSON.parse(reply.result.content[0].text);
    expect(reply.result.isError).toBe(false);
    expect(result).toMatchObject({ status: "unconfirmed", missing: ["client", "client_version"] });
    expect(result).not.toHaveProperty("path");
  });
});
