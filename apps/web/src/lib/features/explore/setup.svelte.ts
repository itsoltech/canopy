import { AgentTool, PermissionMode } from "@canopy/contracts";
import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { hasGitHubRepository, useGitHubStatus } from "./github.svelte.ts";
import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
import {
  matchesTaskConnector,
  type TaskConnector,
  taskConnectorGranted,
  taskToolReady,
} from "#lib/features/onboarding/task-access.ts";
import { taskModels } from "#lib/features/onboarding/task-setup.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { findTask } from "./catalog.ts";
import { useReadyDrafts } from "./ready-drafts.svelte.ts";

/** Show only the current gateway's state, never infer project access from an account sign-in. */
export function useExploreSetup(enabled: () => boolean = () => true) {
  const overview = useOverview();
  const models = useModelCatalog();
  const capabilities = useGatewayCapabilities();
  const settings = useSettings();
  const live = $derived(enabled() && overview.connection === "live" && settings.loaded);
  const supportsConnectors = $derived(capabilities?.supportsMethod("ListConnectors") !== false);
  const access = useConnectorAccounts(() => (live && supportsConnectors ? "all" : undefined));
  const threads = $derived(settings.moduleEnabled("threads"));
  const projects = $derived(overview.ownProjects.filter((p) => !p.archivedAt && p.kind === "project"));
  const online = $derived(overview.ownWorkers.filter((w) => w.online && !w.revokedAt));
  const ready = $derived(online.filter((w) => taskModels(w, models.of(w.id), PermissionMode.READ_ONLY).length));
  const ask = $derived(online.filter((w) => taskModels(w, models.of(w.id), PermissionMode.ASK).length));
  const browser = $derived(ask.some((w) => taskToolReady(w, AgentTool.BROWSER)));
  const desktop = $derived(ask.some((w) => taskToolReady(w, AgentTool.DESKTOP)));

  const connected = $derived(
    !live || access.error || access.loading ? [] : access.accounts.filter((a) => a.status === "connected"),
  );

  const granted = (connector: TaskConnector) =>
    overview.ownProjects.filter(
      (p) =>
        connected.some((a) => matchesTaskConnector(connector, a.connectorType) && taskConnectorGranted(a, p)) &&
        p.workspaces.some((ws) => ask.some((w) => w.id === ws.workerId)),
    );

  const slack = $derived(granted("slack"));
  const email = $derived(granted("mail"));
  const github = useGitHubStatus(() => live);

  const agentReady = $derived(threads && ready.length > 0);

  const summary = $derived.by(() => {
    if (!live) return "Waiting for a connection to Canopy…";
    const count = projects.length;

    const services = new Set(
      access.types.filter((type) => connected.some((a) => a.connectorType === type.id)).map((type) => type.name),
    );

    if (github() === "connected") services.add("GitHub");

    const facts = [
      online.length
        ? `${online.length} ${online.length === 1 ? "computer" : "computers"} online.`
        : "No computers are online.",
      count ? `${count} ${count === 1 ? "project" : "projects"}.` : "",
      !threads ? "Threads is off." : !agentReady ? "You can preview examples before setting up an agent." : "",
      services.size ? `Connected to ${new Intl.ListFormat("en").format([...services])}.` : "",
      threads && browser ? "Agent Browser is available." : "",
      threads && desktop ? "Agent Desktop is available." : "",
    ];

    return facts.filter(Boolean).join(" ");
  });

  const examples = $derived.by(() => {
    const ids: string[] = [];

    if (live && threads) {
      if (slack.length) ids.push("slack-summary");

      if (github() === "connected" && projects.some(hasGitHubRepository)) ids.push("review-pr");

      if (ready.some((worker) => projects.some((p) => p.workspaces.some((ws) => ws.workerId === worker.id))))
        ids.push("weekly-summary");

      if (browser) ids.push("browser");

      if (desktop) ids.push("desktop");

      if (online.length > 1) ids.push("other-computer");

      if (email.length) ids.push("inbox");

      if (agentReady || !ids.length) ids.push("email", "compare-documents");
    }

    if (live && settings.moduleEnabled("bots") && !threads) ids.push("personal-bot");

    return ids.flatMap((id) => findTask(id) ?? []).slice(0, 4);
  });

  return {
    readyDrafts: useReadyDrafts(access),
    canReview(project: string | undefined) {
      return (
        live &&
        capabilities?.confirms("/pull-requests") &&
        github() === "connected" &&
        projects.some((p) => (!project || p.id === project) && hasGitHubRepository(p))
      );
    },
    get checkingDrafts() {
      return (
        !settings.loaded ||
        capabilities?.state === "checking" ||
        (live && (access.loading || models.refreshing.size > 0))
      );
    },
    onlyProject(connector: TaskConnector) {
      const options = connector === "mail" ? email : slack;

      return options.length === 1 && options[0]?.kind === "project" ? options[0].id : undefined;
    },
    get examples() {
      return examples;
    },
    get summary() {
      return summary;
    },
    get suggestInbox() {
      return (
        live &&
        threads &&
        agentReady &&
        !access.loading &&
        !access.error &&
        access.types.some((type) => matchesTaskConnector("mail", type.id)) &&
        !connected.some((a) => matchesTaskConnector("mail", a.connectorType))
      );
    },
    get suggestSetup() {
      return live && threads && !agentReady;
    },
    get accessUnavailable() {
      return live && (Boolean(access.error) || github() === "error");
    },
    get checking() {
      return live && (access.loading || github() === "checking");
    },
  };
}
