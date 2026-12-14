import { expect, test } from "bun:test";
import { isDesktopActivityRoute, isDesktopRoute } from "@canopy/ui/desktop";
import { AppRoutes } from "../src/app-routes.ts";
import { settingsMenu } from "../src/settings-menu.ts";

const id = "0196f0c1-0000-7000-8000-000000000000";
const linkedId = `${id}~0123456789abcdef`;

test("desktop route IPC accepts only the Settings, conversation and module routes", () => {
  for (const path of [
    "/settings",
    "/settings/connectors",
    "/settings/projects/project-id",
    "/threads/thread-id~home-id",
    "/bots/bot-id",
    "/projects",
    `/projects/${id}`,
    `/projects/${linkedId}`,
    "/connectors",
    "/connectors/github",
    "/connectors/mcp-server",
    "/pull-requests",
    `/pull-requests/${id}`,
    `/pull-requests/${linkedId}`,
    "/issues",
    "/skills",
    "/automations",
  ])
    expect(isDesktopRoute(path)).toBe(true);

  for (const path of [
    undefined,
    null,
    {},
    1,
    "/",
    "/desktop?settings=1",
    "/settings-other",
    "//settings",
    "https://example.com/settings",
    "javascript:alert(1)",
    "/settings/../desktop",
    "/settings/%2e%2e/desktop",
    "/settings\\desktop",
    "/settings?next=/desktop",
    "/settings#other",
    "/settings\n",
    "/threads",
    "/bots/bot-id/other",
    "/threads/thread-id\n",
    "/threads/%2e%2e",
    "/bots/bot-id?next=/desktop",
    "/projects/",
    "/projects/new",
    "/projects-old",
    "/connectors/github/more",
    "/connectors/unknown",
    "/connectors%2fmcp-server",
    "/connectors/github?next=/desktop",
    "/connectors/mcp-server#access",
    "/connectors\n",
    `/projects/${id}%2Fother`,
    `/projects/${id}~0123456789abcdeg`,
    `/projects/${linkedId}/details`,
    `/pull-requests/${id}\n`,
    `/pull-requests/${id}~0`,
    `/pull-requests/${id}?next=/desktop`,
    `/issues/${id}`,
    "/skills/",
    "/skills/more",
    "/skills?reviewSkill=abc",
    "/automations/more",
    "/automations?next=/desktop",
    "https://example.com/connectors",
    "canopy://connectors",
    "//connectors",
  ])
    expect(isDesktopRoute(path)).toBe(false);
});

test("activity routes remain limited to threads and bots", () => {
  expect(isDesktopActivityRoute(`/threads/${linkedId}`)).toBe(true);
  expect(isDesktopActivityRoute(`/bots/${id}`)).toBe(true);

  for (const path of [
    "/settings/connectors",
    `/projects/${id}`,
    `/pull-requests/${linkedId}`,
    "/connectors/github",
    "/issues",
    "/skills",
    "/automations",
  ])
    expect(isDesktopActivityRoute(path)).toBe(false);
});

test("route requests wait for the renderer and survive document loading", () => {
  const routes = new AppRoutes();
  const delivered: [string, boolean | undefined][] = [];
  const target = { send: (_channel: string, path: string, keyboard?: boolean) => delivered.push([path, keyboard]) };
  routes.open(target, "/settings");
  routes.open(target, "/connectors");
  expect(delivered).toEqual([]);
  routes.ready(target);

  expect(delivered).toEqual([["/connectors", undefined]]);
  routes.loading(target);
  routes.open(target, "/settings/general", true);
  routes.open(target, "/desktop");
  routes.ready(target);
  routes.ready(target);

  expect(delivered).toEqual([
    ["/connectors", undefined],
    ["/settings/general", true],
  ]);
  routes.open(target, "/settings", false);
  expect(delivered.at(-1)).toEqual(["/settings", false]);
});

test("the Settings accelerator opens app settings and changing desktop mode has no accelerator", () => {
  let opened = "";

  const items = settingsMenu(
    (keyboard) => {
      opened = keyboard ? "shortcut" : "menu";
    },
    () => {
      opened = "mode";
    },
  );

  expect(items[0].label).toBe("Settings…");
  expect(items[0].accelerator).toBe("CmdOrCtrl+,");
  expect(items[1].label).toBe("Change desktop mode…");
  expect(items[1]).not.toHaveProperty("accelerator");
  items[0].click(undefined, undefined, { triggeredByAccelerator: true });
  expect(opened).toBe("shortcut");
  items[0].click(undefined, undefined, {});
  expect(opened).toBe("menu");
  items[1].click();
  expect(opened).toBe("mode");
});
