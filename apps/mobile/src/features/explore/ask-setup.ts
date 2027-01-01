import { useIsFocused } from "expo-router";
import type { ExploreTask } from "@canopy/client-state/discovery/catalog";
import { missingAccounts } from "@canopy/client-state/discovery/message-check";
import { matchesTaskConnector, type TaskConnector } from "@canopy/client-state/discovery/task-access";
import { settingsSectionMethods } from "@canopy/ui/settings";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useSettingsResource } from "../settings/resource";
import { useSettingsCatalog } from "../settings/section-catalog";
import { useAvailability } from "./availability";
import { examplesById, starters } from "./Examples";

/** Reuse the same cached reads as Settings. No question text goes to the gateway. */
export function useAskSetup(projectId?: string) {
  const { loaded, stream } = useOverview();
  const { modulesReady, threadsEnabled, botsEnabled } = useAppearance();
  const focused = useIsFocused();
  const live = loaded && stream.connection === "live" && modulesReady;
  const catalog = useSettingsCatalog();

  const sections = catalog.available.filter(
    ({ href }) =>
      !catalog.waitingFor(href) && (!catalog.error || href === "/settings/mobile" || !(href in settingsSectionMethods)),
  );

  const connectors = live && threadsEnabled && sections.some((s) => s.href === "/settings/connectors");
  const github = live && threadsEnabled && sections.some((s) => s.href === "/settings/github");
  const data = useAvailability(connectors);

  const accounts = useSettingsResource(
    "ListGitHubAccounts:",
    (api, signal) => api.listGitHubAccounts({}, { signal }),
    focused && github,
  );

  const connected =
    connectors && !data.access.error ? (data.access.data?.accounts.filter((a) => a.status === "connected") ?? []) : [];

  const hasGitHub = github && !accounts.error && accounts.data?.accounts.some((a) => a.status === "connected");
  const projects = data.places.filter((p) => p.kind === "project");
  const readOnly = live && threadsEnabled ? data.options(false) : [];
  const draft = readOnly.find(({ project }) => (projectId ? project.id === projectId : project.kind === "scratch"));
  const places = new Set(connected.length ? data.options(true).map(({ project }) => project) : []);

  const granted = (source: TaskConnector) =>
    [...places].filter(
      (project) => (!projectId || project.id === projectId) && !missingAccounts(source, project, connected).length,
    );

  const allowed = { mail: granted("mail"), slack: granted("slack") };
  const candidates = examplesById(["slack-summary", "inbox", "weekly-summary", "browser", "desktop"]);

  const examples =
    live && threadsEnabled
      ? candidates.filter(
          (task) =>
            !task.destination && (task.connector ? allowed[task.connector].length > 0 : data.ready(task, projectId)),
        )
      : [];

  if (
    hasGitHub &&
    projects.some(
      (p) =>
        (!projectId || p.id === projectId) &&
        p.workspaces.some((ws) => /^github\.com\/[^/]+\/[^/]+$/i.test(ws.gitOrigin)),
    )
  ) {
    examples.splice(2, 0, ...examplesById(["review-pr"]));
  }

  if (live && threadsEnabled && data.computers.length > 1) examples.push(...examplesById(["other-computer"]));

  if (threadsEnabled) examples.push(...starters);
  else if (botsEnabled) examples.push(...examplesById(["personal-bot"]));

  // Only share counts and known product names in the optional help draft.
  const services = [
    connected.some((a) => matchesTaskConnector("mail", a.connectorType)) && "email",
    connected.some((a) => matchesTaskConnector("slack", a.connectorType)) && "Slack",
    hasGitHub && "GitHub",
  ].filter(Boolean);

  const count = data.computers.length;

  const summary = !live
    ? "Waiting for a connection to Canopy…"
    : [
        count ? `${count} ${count === 1 ? "computer" : "computers"} online.` : "No computers are online.",
        projects.length ? `${projects.length} ${projects.length === 1 ? "project" : "projects"}.` : "",
        !threadsEnabled
          ? "Threads is off."
          : data.checked && !readOnly.length
            ? "You can preview examples before setting up an agent."
            : "",
        services.length ? `Connected to ${services.join(", ")}.` : "",
        examples.some((t) => t.id === "browser") && "Agent Browser is available.",
        examples.some((t) => t.id === "desktop") && "Agent Desktop is available.",
      ]
        .filter(Boolean)
        .join(" ");

  return {
    onlyProject(task: ExploreTask) {
      if (task.destination || !task.connector) return;
      const options = allowed[task.connector];

      return options.length === 1 && options[0]?.kind === "project" ? options[0].id : undefined;
    },
    modulesReady,
    threadsEnabled,
    sections,
    catalog,
    summary,
    live,
    draft,
    examples: examples.slice(0, 4),
    checking: (connectors && data.access.initialLoading) || (github && accounts.initialLoading),
    unavailable: connectors && data.access.error ? "connectors" : github && accounts.error ? "github" : undefined,
    suggestSetup: live && threadsEnabled && data.checked && !readOnly.length,
    checked: data.checked,
  };
}

export type AskSetup = ReturnType<typeof useAskSetup>;
