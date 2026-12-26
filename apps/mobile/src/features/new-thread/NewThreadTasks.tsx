import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { AgentTool, type ui } from "@canopy/contracts";
import { findTask, searchTasks } from "@canopy/client-state/discovery/catalog";
import { slackSummaryRequest } from "@canopy/client-state/discovery/follow-up";
import { asksAboutCapabilities } from "@canopy/client-state/discovery/intent";
import { asksForMessageCheck } from "@canopy/client-state/discovery/message-check";
import { draftRequest, newThreadDraftTasks } from "@canopy/client-state/discovery/new-thread-draft-tasks";
import { taskToolReady } from "@canopy/client-state/discovery/task-access";
import { tips } from "@canopy/client-state/discovery/tips";
import { useAppearance } from "../../state/appearance";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { Button } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useAccessScope, useProjectAccounts } from "../composer/access-accounts";
import { useDiscovery } from "../explore/actions";
import { TipMenu } from "../explore/TipMenu";
import { useDevicePreferences } from "../settings/device-preferences";
import { startsWithShellCommand } from "../threads/sandbox";
import { materialHint } from "./material";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

function contextualTasks(
  project: ui.Project | undefined,
  worker: ui.Worker | undefined,
  workers: ui.Worker[],
  slack: boolean,
  github: boolean,
) {
  const ids: string[] = [];
  const repository = project?.workspaces.some((item) => item.gitOrigin);

  if (project?.kind === "project") ids.push(repository ? "codebase" : "weekly-summary");

  if (slack) ids.push("slack-summary");

  if (github) ids.push("review-pr");

  if (worker && taskToolReady(worker, AgentTool.BROWSER)) ids.push("browser");

  if (workers.filter((w) => w.online && !w.revokedAt).length > 1) ids.push("other-computer");

  if (project?.kind === "project") {
    if (repository) ids.push("weekly-summary", "bug-report");
    else ids.push("organize-files");
  }

  ids.push("email", "compare-documents", "prepare-meeting");

  return ids.flatMap((id) => findTask(id) ?? []).slice(0, 3);
}

function useTaskSuggestions() {
  const { tipsEnabled } = useAppearance();
  const { view, viewLoaded, setView } = useDevicePreferences();

  return {
    tipsEnabled,
    enabled: tipsEnabled && viewLoaded && view.taskSuggestions,
    menu: <TipMenu hideLabel={tips.hideTasks} onhide={() => setView({ taskSuggestions: false })} />,
  };
}

function SuggestionRow({ children, menu }: { children: ReactNode; menu: ReactNode }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>{children}</View>
      {menu}
    </View>
  );
}

export function NewThreadTasks({ state, empty }: { state: State; empty: boolean }) {
  const { client } = useSession();
  const { explore } = useDiscovery();
  const { tipsEnabled, enabled, menu } = useTaskSuggestions();
  const scope = useAccessScope(state.worker, state.workspace);
  const { project, worker, linked } = scope;
  const projectId = project?.kind === "project" ? project.id : undefined;
  const visible = empty && enabled;
  const access = useProjectAccounts(scope, visible && !!worker);
  const repository = visible && project?.workspaces.some((ws) => /^github\.com\/[^/]+\/[^/]+$/i.test(ws.gitOrigin));
  const readGitHub = Boolean(visible && worker && !linked && projectId && repository && client && access.online);

  const github = useSharedQuery(
    "ListGitHubAccounts:",
    (signal) => client!.api.listGitHubAccounts({ homeId: "" }, { signal }),
    readGitHub,
    30_000,
  );

  if (!tipsEnabled) return null;

  const tasks = visible
    ? contextualTasks(
        project,
        worker,
        state.workers,
        Boolean(access.accounts?.some((account) => account.connectorType === "slack")),
        Boolean(
          readGitHub &&
          !github.error &&
          !github.stale &&
          github.data?.accounts.some((account) => account.status === "connected"),
        ),
      )
    : [];

  return (
    <View style={{ gap: 8 }}>
      <SuggestionRow menu={visible && menu}>
        <Button
          variant="text"
          size="sm"
          title="Explore Canopy"
          multiline
          onPress={() => explore(undefined, projectId)}
        />
      </SuggestionRow>
      {tasks.map((task) => (
        <Button key={task.id} title={task.title} multiline onPress={() => explore(task.id, projectId)} />
      ))}
    </View>
  );
}

function matchingExample(query: string) {
  if (query.length < 5 || query.length > 180 || /[\n\r]/.test(query)) return;
  const [match] = searchTasks(query);

  return match && match.message !== query ? match : undefined;
}

/** The action lane never takes text from a chip label, file name or URL to build an instruction. */
export function DraftActionsLane({ state }: { state: State }) {
  const c = useColors();
  const discovery = useDiscovery();
  const { enabled, menu } = useTaskSuggestions();
  const scope = useAccessScope(state.worker, state.workspace);
  const { project } = scope;
  const projectId = project?.kind === "project" ? project.id : undefined;
  const { message } = state;
  const { text, mentions, quotes } = message.value;
  const files = message.files.files;
  const hint = materialHint(message.persistent);

  const request =
    enabled && !hint && !quotes?.length && !startsWithShellCommand(text) ? draftRequest(text, mentions) : undefined;

  const actions = request === undefined ? [] : newThreadDraftTasks(request, mentions, files);

  const plain =
    !actions.length && !mentions.length && !files.length && request && !/^https?:\/\//i.test(request) ? request : "";

  const checkSlack = Boolean(plain && scope.worker && slackSummaryRequest(plain));
  const access = useProjectAccounts(scope, checkSlack);
  const example = matchingExample(plain);

  if (hint?.files)
    return <Button title="Attach files" size="sm" icon="paper-clip" onPress={() => void message.files.pickFiles()} />;

  if (actions.length)
    return (
      <SuggestionRow menu={menu}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.row, { paddingHorizontal: 4 }]}
        >
          <Text style={[styles.meta, { color: c.muted }]}>Add to draft</Text>
          {actions.map((action) => (
            <Button
              key={action.label}
              title={action.label}
              label={"Add to draft, " + action.label}
              size="sm"
              onPress={() => message.appendText(action.message)}
            />
          ))}
        </ScrollView>
      </SuggestionRow>
    );

  if (!plain) return null;

  function suggestion(title: string, onPress: () => void) {
    return (
      <SuggestionRow menu={menu}>
        <Button size="sm" multiline title={title} onPress={onPress} />
      </SuggestionRow>
    );
  }

  if (asksAboutCapabilities(plain)) return suggestion("See what’s available", () => discovery.ask(plain, projectId));

  if (asksForMessageCheck(plain)) return suggestion("Plan a message check", () => discovery.plan(plain, project?.id));

  if (checkSlack && access.enabled && access.accounts && !access.accounts.some((a) => a.connectorType === "slack"))
    return suggestion("Check Slack access", () => discovery.explore("slack-summary", projectId));

  if (example) return suggestion("See example", () => discovery.explore(example.id, projectId));

  return null;
}
